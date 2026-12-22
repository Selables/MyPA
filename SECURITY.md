# Security

This document describes how MY P.A. protects account data, what it guarantees, what it does
**not** guarantee, and how the protections were tested. It is written to be accurate rather than
reassuring: where the free hosting plan imposes limits, they are stated.

## Summary

| Area | Protection |
|---|---|
| Sign-in passwords | Handled by Firebase Authentication, which stores only salted, memory-hard **scrypt hashes**. The app never stores or logs them. Policy enforced server-side: 10+ characters with upper case, lower case, number and symbol. |
| Account isolation | Firestore security rules: every document under `users/{uid}` is readable and writable only when `request.auth.uid == uid`. Verified with negative tests (below). |
| Personal Vault | **Zero-knowledge**: encrypted and decrypted only in your browser with AES-256-GCM. The service stores ciphertext and wrapped keys; it cannot decrypt your vault. |
| Stored website passwords | Encrypted (not hashed) inside the vault, because you need to read them back. |
| Files | Stored privately in Firestore under your account; no public URLs exist. Secret (vault) files are encrypted on your device before upload. |
| Transport | HTTPS only (GitHub Pages and Google APIs). |
| Browser hardening | Strict Content-Security-Policy, all output HTML-escaped, no third-party analytics or ads, no inline scripts. |
| Audit | Append-only security log of sign-ins, vault events, exports and deletions — never secret values. |

## Threat model

Protected against:

- Another signed-in user reading, changing, downloading or deleting your data by editing URLs,
  ids or API requests — rules check the authenticated uid on every request.
- Anyone without an account — every unauthenticated request is denied.
- A database leak or an insider at the hosting provider reading vault contents — they would hold
  only AES-256-GCM ciphertext and keys wrapped with a key derived from your master password.
- Ciphertext being swapped between entries or accounts — the AES-GCM associated data binds each
  ciphertext to your uid and the entry/file id, so a moved ciphertext fails to decrypt.
- Brute-forcing the master password online — the app throttles unlock attempts; offline guessing
  is slowed by 600 000 PBKDF2 iterations per guess.
- Malicious files — only an allow-list of types is accepted, each checked by its binary
  signature; HTML, SVG, scripts and executables are refused, and previews are rendered from
  `blob:` URLs inside a CSP that forbids script execution from them.
- Stored XSS — every value rendered into the page is escaped; links are restricted to
  `http(s)`, `mailto` and `tel`.

Not protected against (inherent to a browser app):

- A compromised device, browser extension or malware on your computer while the vault is
  unlocked.
- Someone who knows both your account password and your master password (or recovery key).
- A modified copy of the app served from a different site. Always use the official address.

## Personal Vault cryptography

All operations use the browser's Web Crypto API (`crypto.subtle`); there is no custom
cryptography.

```
master password ──PBKDF2-HMAC-SHA256, 600 000 iterations, 16-byte random salt──▶ KEK (AES-256)
recovery key (160-bit random, Base32) ──PBKDF2, 210 000 iterations, own salt──▶ RKEK (AES-256)

DEK = 32 random bytes (the vault data key)
  meta/vault.wCt = AES-256-GCM(KEK,  DEK, aad = "mypa/dek/v1/{uid}/{keyVersion}")
  meta/vault.rCt = AES-256-GCM(RKEK, DEK, aad = "mypa/dek-recovery/v1/{uid}/{keyVersion}")

vault entry  = AES-256-GCM(DEK, JSON, aad = "mypa/vault-entry/v1/{uid}/{entryId}")
secret file  = per-file key FK (random 256-bit), wrapped by DEK (aad "mypa/file-key/v1/{uid}/{fileId}")
               each 900 KiB chunk = AES-256-GCM(FK, chunk, aad "mypa/file-chunk/v1/{uid}/{fileId}/{i}")
               name/type          = AES-256-GCM(DEK, meta,  aad "mypa/file-meta/v1/{uid}/{fileId}")
```

- Every encryption uses a fresh random 96-bit IV; GCM's 128-bit tag authenticates every
  decryption, so tampering is detected.
- The DEK is imported as a **non-extractable** `CryptoKey` after unlock. Locking (manual,
  inactivity timer, sign-out, or the tab staying hidden past the lock time) drops it and every
  decrypted entry from memory.
- **Login password ≠ master password.** Resetting the account password by email does not reveal
  or reset the vault. Only the master password or the recovery key can unlock it. If both are
  lost the vault cannot be recovered — by design.
- **Key management:** change master password (re-wraps the DEK), new recovery key (re-wraps with
  a new recovery key and invalidates the old one), and **key rotation** (generates a new DEK and
  re-encrypts every entry and secret-file key in one atomic batch, increasing `keyVersion`;
  up to 450 items per rotation).
- **What the server can see:** for each vault entry only its kind (credential, record, identity,
  financial), timestamps and ciphertext size; for secret files only their size and timestamps.
- **Clipboard:** copied secrets are cleared from the clipboard after 30 seconds (if the clipboard
  still contains them). Reveal and copy actions are recorded in the security log without values.
- **Search and notifications** never include secret values; vault titles appear in search only
  while the vault is unlocked, and vault expiry/password-age notifications use generic text.
- Unlock throttling: after 5 failed attempts the next attempt waits 30 s, doubling up to 15 min.
  This is a client-side measure; the real protection against guessing is the KDF cost.

Because the server never holds the master password, the recovery key or the DEK, **the vault is
end-to-end encrypted between your own devices.** The rest of the workspace (schedule, activities,
contacts, ordinary files, …) is **not** end-to-end encrypted: it is protected by authentication,
security rules and Google's encryption at rest, which means the hosting provider could technically
access it.

## Authentication

- Email/password through Firebase Authentication; sessions are Firebase ID tokens (1-hour lifetime,
  refreshed automatically). "Keep me signed in" chooses persistent vs. session-only storage.
- Email verification, password reset by email link, change password (requires re-entering the
  current password), change email (verification link sent to the new address).
- Two-step verification with an authenticator app (TOTP). **Requires** TOTP multi-factor
  authentication to be enabled for the Firebase project. It is an Identity Platform feature, which
  the Firebase console showed as "Upgrade to enable" when this installation was set up. Until it is
  enabled, enrolment shows an explicit "not enabled for this installation" message.
- Inactivity lock screen (default 30 min) and separate vault auto-lock (default 5 min). The app
  lock is remembered on the device (only the account id, in `localStorage`), so reloading the page
  or opening a new tab shows the lock screen again; a fresh sign-in or signing out clears it.
  Locking closes any open dialog, so decrypted details never stay on screen.
- **Forgot password on the lock screen** sends the reset link to the signed-in account's own
  address (shown masked) without signing out; the request is recorded in the security log. A
  reset revokes the account's refresh tokens, so if the lock screen stays open long enough for
  the current ID token to expire, Firebase signs the session out and the new password is
  entered on the sign-in page instead.
- Every password field has a show/hide eye. Password fields have spell-check, autocorrect and
  autocapitalisation off, so a password shown in plain text is never sent to a browser's online
  spelling service, and passwords are read exactly as typed (never trimmed).
- The list of other active sessions/devices cannot be read from the browser with Firebase; the
  security page shows the current session and the sign-in history from the audit log, and offers
  sign-out. Changing the password revokes other sessions' refresh tokens.

## Data isolation and validation (Firestore rules)

The rules (`firestore.rules`) enforce:

- Owner-only access to `users/{uid}/**`; no collection-group or cross-user queries are possible.
- Field allow-lists and length limits for the profile; required title/name and a field cap for
  records; exact shape for vault entries (`iv` 12 bytes, `ct` ≤ 512 KiB, known `kind`).
- Birthdays: a real day/month (29 February allowed), a birth year between 1900 and the current
  year or none, and length limits on every text and list field.
- **Quota enforcement:** a file record can be created only together with an increase of
  `meta/usage` by exactly its size, within the quota (`quotas/{uid}` or 100 MiB); deletion must
  decrease it by exactly its size. Size, chunk count, kind and vault flag are immutable.
- Chunks can be written only while the file is `uploading` and only within its chunk count.
- `quotas/{uid}` is read-only for clients. `meta/usage` cannot be deleted except during account
  deletion.
- The audit log is append-only, its timestamp must be the server time, and only listed fields
  are accepted.

## Privacy

- No analytics, tracking pixels, advertising or third-party scripts other than the Firebase SDK
  from `gstatic.com` and Google Fonts.
- Errors are reported to the user, not to a remote service. Console messages contain error codes
  only, never record contents or secrets.
- Closed-app birthday alerts are off until the user turns them on for a device. Then the names and
  messages of the next 8 days of birthday alerts are kept in that browser's IndexedDB (`mypa-bg`),
  readable by the MY P.A. origin only, and deleted on sign-out or when the option is turned off.
  Nothing else is stored on the device, and the service worker still caches nothing.
- Export: Settings → Data & privacy (JSON of all records; vault encrypted unless you choose to
  decrypt it while unlocked; ZIP of files).
- Deletion: Settings → Account → Delete account removes every record, file, vault item, the
  security log and the sign-in account after password confirmation.

## Tests

Automated and manual security checks performed for release 1.0.0:

**Unit tests** (`tests/unit.html`, 68 passing) include: wrong master password fails; ciphertext
moved to another uid/entry fails (AAD); tampered ciphertext fails; IVs are unique; ciphertext does
not contain plaintext; PBKDF2 cost is real; recovery key format and randomness; password generator
character classes and uniqueness; XSS escaping; `javascript:`/`data:` links rejected; CSV formula
injection neutralised; executables, HTML and SVG uploads refused; HTML renamed to `.png` and
executables renamed to `.pdf` rejected by signature; ZIP path traversal stripped.

**Rules — anonymous** (`tests/rules-anonymous.ps1`, against the live database): reading a profile,
listing users, reading vault keys, listing vault items, reading a file chunk, creating a record,
reading or raising a quota and reading an unknown collection are all `403 PERMISSION_DENIED`.

**Rules — cross-account** (Firebase Rules Playground against the published rules, user `bob`
acting on user `alice`'s data):

| Request | Expected | Result |
|---|---|---|
| bob get `users/alice/schedules/s1` | deny | denied |
| alice get `users/alice/schedules/s1` (control) | allow | allowed |
| bob get `users/alice/meta/vault` | deny | denied |
| bob get `users/alice/files/f1/chunks/0` | deny | denied |
| bob get `users/alice` | deny | denied |
| bob get `users/alice/vault/v1` | deny | denied |
| bob delete `users/alice/files/f1` | deny | denied |
| alice delete `users/alice/schedules/s1` (control) | allow | allowed |
| alice delete her own `audit/a1` (append-only) | deny | denied |
| alice delete `quotas/alice` | deny | denied |
| alice delete `meta/usage` outside account deletion | deny | denied |

## Known limitations

- **Orphaned chunks:** rules cannot verify that all chunks of a deleted file were deleted, so an
  account owner who bypasses the app could leave content chunks behind that no longer count
  towards their quota. This affects only that owner's own storage use (never other users' data).
  The app always deletes chunks before the file record.
- **No server-side antivirus.** Upload checks are type and signature based.
- **Reminders without a server** fire only while the app is open (see README).
- **No server-side rate limiting** beyond Firebase's own protections (Auth has built-in abuse
  protection; App Check is not configured).
- Backups are not automatic on the Spark plan; use the export feature.

## Reporting a vulnerability

Please open a private security advisory on the GitHub repository rather than a public issue.
