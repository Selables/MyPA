# API documentation

MY P.A. has **no custom HTTP API and no application server**. The browser talks to two Google
services through the official Firebase JavaScript SDK (v13.5.1, loaded from `gstatic.com`):

| Service | Used for | Endpoint family |
|---|---|---|
| Firebase Authentication | register, sign-in, email verification, password reset, MFA | `identitytoolkit.googleapis.com`, `securetoken.googleapis.com` |
| Cloud Firestore | all data, real-time listeners | `firestore.googleapis.com` |

Authorisation is enforced by [`firestore.rules`](firestore.rules); the data contract is in
[DATABASE_SCHEMA.md](DATABASE_SCHEMA.md). This document describes the internal JavaScript modules
that pages use. All modules are ES modules under `assets/js/core/`.

---

## `store.js` — data access

Real-time cache of the signed-in user's collections.

| Function | Description |
|---|---|
| `start(uid)` / `stop()` | Open / close listeners for every collection plus `meta/usage`, `meta/vault`, `quotas/{uid}`. |
| `whenReady(names?)` | Promise that resolves when the named (or all) listeners have delivered their first snapshot. |
| `onChange(names, cb)` | Subscribe to changes (`names = null` for all); returns an unsubscribe function. |
| `all(name, {deleted})` | Records of a collection, excluding recycle-bin items unless `deleted: true`. |
| `trashed(name)` | Recycle-bin items of a collection. |
| `get(name, id)` | One record from the cache. |
| `create(name, data, id?)` | Add a record with `createdAt`/`updatedAt`/`deletedAt: null`; returns the id. |
| `update(name, id, patch)` | Merge fields and refresh `updatedAt`. |
| `softDelete(name, id)` / `restore(name, id)` | Move to / from the recycle bin. |
| `destroy(name, id)` | Permanently delete. |
| `profile()`, `saveProfile(patch)`, `savePrefs(patch)` | Profile document and preferences. |
| `usage()`, `vaultMeta()`, `quotaOverride()` | Meta documents. |
| `ensureAccountDocs(user, extra)` | Create the profile and usage documents on first sign-in. |

Collections: `schedules`, `activities`, `meetings`, `contacts`, `memories`, `reminders`,
`notifications`, `folders`, `files`, `vault`, `profile` (pseudo-name for change events).

## `files.js` — file storage

| Function | Description |
|---|---|
| `classify(name)` | `{ext, mime, kind, sig}` from the allow-list, or `null` if the type is not accepted. |
| `sniff(blob, sig)` | Check the file's binary signature matches its claimed type. |
| `validateFile(file)` | Type, signature, size (≤ 50 MiB) and quota check; throws a user-readable error. |
| `uploadFile(file, {folderId, inVault, ownerEntry, onProgress, description, tags})` | Transactionally create the file record and increase `meta/usage`, then write chunks (encrypted for vault files) and mark `ready`. Returns the id. |
| `enqueueUploads(fileList, opts)` | Upload several files with a visible queue; returns `{ids, failed}`. |
| `getFile(id, {onProgress})` | Download and reassemble (and decrypt) a file; returns `{blob, name, mime}`. Cached briefly in memory. |
| `downloadFile(id)` | Save a file to the device. |
| `renameFile`, `moveFiles`, `copyFile` | Organise files; copy re-uploads so quota stays correct. |
| `trashFile(id)` / `purgeFile(id)` | Recycle bin / permanent delete (chunks first, then the record together with the usage decrease). |
| `folderPath`, `descendantFolderIds`, `trashFolder` | Folder helpers; a folder is trashed with its contents. |
| `usedBytes()`, `quotaBytes()`, `storageBreakdown()` | Storage figures. |

## `crypto.js` — Personal Vault

| Function | Description |
|---|---|
| `isSetUp()`, `isUnlocked()`, `onVaultChange(cb)` | State. |
| `setupVault(masterPassword)` | Create keys; returns the recovery key (shown once). |
| `unlock(masterPassword)` | Derive the key, unwrap the data key, decrypt entries into memory. Throttled after failures (`unlockWaitMs()`). |
| `recover(recoveryKey, newMasterPassword)` | Unlock with the recovery key and set a new master password. |
| `changeMasterPassword(current, next)` | Re-wrap the data key. |
| `regenerateRecoveryKey(masterPassword)` | New recovery key; the old one stops working. |
| `rotateKey(masterPassword)` | New data key; re-encrypts every entry and secret-file key atomically. |
| `lock(reason)` | Forget keys and plaintext. |
| `encryptEntry(id, obj)` | Returns `{iv, ct, kv}` for a vault document. |
| `entries(kind?, {deleted})`, `entry(id)` | Decrypted entries (in memory only). |
| `newFileKey`, `encryptFileMeta`, `decryptFileMeta`, `encryptChunk`, `decryptChunk` | Secret-file encryption. |
| `generatePassword(opts)` | Cryptographically random password (`crypto.getRandomValues`, rejection sampling). |
| `copySecret(text, seconds)` | Copy and clear the clipboard after `seconds` if unchanged. |

## `reminders.js` — reminder engine

| Function | Description |
|---|---|
| `TYPES` | Notification types with labels and icons. |
| `collect(from, to)` | All reminder events in a time window (schedules incl. recurrences, meetings, follow-ups, deadlines, overdue, custom, birthdays, vault expiry/password age when unlocked). |
| `upcoming(days)` | Convenience wrapper for the coming days. |
| `notify({key, type, title, body, link, missed, celebrate})` | Write a notification with a deterministic id and show a browser notification if allowed by preferences and permission. With `celebrate` (a hash link), the pop-up gets a "Mark as celebrated" button. |
| `startEngine()` / `stopEngine()` | 30-second tick with a 48-hour catch-up window. |
| `browserPermission()`, `requestBrowserPermission()`, `browserAllowed(type)` | Notification permission and preference helpers. |

## `birthdays.js` — birthday calendar

| Function | Description |
|---|---|
| `ALERTS`, `DEFAULT_ALERTS`, `RELATIONS` | Alert choices (minutes before the start), the default `[1440, 10, 0]`, relationship options. |
| `validDate(day, month, year?, thisYear?)` | True for a real date; the year is optional (1900 – this year). |
| `dateIn(b, year)` | The day key a birthday falls on that year (29 Feb → 28 Feb outside leap years). |
| `nextBirthday(b, fromKey)` / `currentOccurrence(b, fromKey)` | `{ key, year, age, days }` for the next birthday, or the one in the last 7 days. |
| `startsAt(b, year)` | When the birthday starts (its date at `time`, in the user's time zone). |
| `alertText(b, minutes, year)` | Friendly title and body naming the person (and the age when the year is known). |
| `birthdayAlerts(from, to, list?)` | Engine items with keys `b_{id}_{year}_{minutes}`; skips celebrated years. |
| `parseAlertKey(key)` | `{ id, year, minutes }` or `null`. |
| `setCelebrated(id, year, on)` | Marks or un-marks a year and marks that year's birthday notifications read. |
| `bgStatus()`, `enableBackground()`, `disableBackground()`, `syncBackgroundPlan()`, `clearBackgroundOnSignOut()` | Optional closed-app alerts (installed app, Chrome/Edge Periodic Background Sync); the next 8 days of alerts are kept in IndexedDB `mypa-bg` on this device only. |

## `audit.js` — security log

`audit(action, target, targetId, meta)` appends an entry; only `count`, `kind`, `method`,
`reason`, `version`, `bytes`, `status` are kept from `meta`, so secret values cannot be logged by
mistake. `loadAudit(max)` reads recent entries. `AUDIT_LABELS` maps action codes to text.

## `install.js` — install as an app

`initInstall()` (called at start-up) keeps the browser's `beforeinstallprompt` event;
`promptInstall()` opens the browser's install dialog or, where browsers have none (Safari,
Firefox), `showInstallHelp()` with platform-specific steps; `isInstalled()`, `canPrompt()`,
`installAvailable()`, `platform()`, `onInstallChange(cb)`, and `mountInstallButton(el, opts)`
which keeps an "Install app" button in sync.

## `update.js` — staying on the current release

`watchForUpdates()` (called at start-up) checks the published `config.js` version 15 seconds
after start, whenever the window comes back into view, and every 10 minutes, and shows a "new
version is ready" bar with a Reload button. `checkForUpdate({ force })` returns the newer version or
`null`; `reloadFresh()` downloads every loaded script and stylesheet again (bypassing the browser's
10-minute cache) and reloads. `compareVersions(a, b)` and `versionIn(text)` are pure helpers.
The router's error screen offers **Reload app** (`reloadFresh`) next to **Try again**.

## `bin.js` — recycle bin

`binItems()`, `restoreItem(col, id)`, `purgeItem(col, id)`, `emptyBin(items)`,
`purgeExpired()` (runs at start-up using `retentionDays()`).

## `time.js` — time zones and recurrence

`setTimePrefs({tz, dateFormat, timeFormat, weekStart})`, `fromParts(y, m, d, h, mi, tz)`,
`dayKey(ms)`, `occurrences(event, from, to)`, `nextOccurrence(event, after)`,
`describeRecurrence(rec)`, formatting helpers (`fmtDate`, `fmtTime`, `fmtDateTime`,
`fmtRelative`, …).

## `utils.js` and `ui.js`

- `html`\`…\` / `raw()` / `mount(el, html)` — escaped templating.
- `safeHref`, `toCSV` (formula-injection safe), `parseCSV`, `matches`, `highlight`,
  `formatBytes`, `safeFilename`, `downloadBlob`.
- `openModal`, `formModal`, `confirmDialog` (optional typed confirmation), `promptDialog`,
  `toast`, `toastError`, `field`, `menu`, `donut`, `barChart`, `progressBar`, `emptyState`.
- `passwordInput({ name, id, value, placeholder, autocomplete, attrs, cls, what, buttons })` — a
  password field with a show/hide eye inside it (spell-check off, never trimmed). `field()` with
  `type: 'password'` uses it. One document-level handler serves every `[data-pw-eye]` button.
- `closeDialogs()` closes every dismissible dialog (used on navigation and on vault/app lock).

## `session.js` — inactivity locks

`startSession({ onAppLock, onVaultLock })`, `stopSession()`, `unlockApp()`, `isAppLocked()`,
`clearRememberedLock()`. The app lock is remembered in `localStorage` (`mypa.appLocked` = account
id) so a reload keeps the lock screen; sign-in and sign-out clear it.

## Lock screen (`app.js`, `pages/auth.js`)

`showLockScreen()` draws the lock screen; `sendResetToSelf()` emails a reset link to the signed-in
user and records `auth.password_reset_requested`; `maskEmail(email)` gives `se••••@gmail.com`.

## Routes

Hash routes handled by `app.js` (query parameters in brackets):

`#/login`, `#/register`, `#/forgot`, `#/dashboard`, `#/schedule` [date, open, new],
`#/activities` [open, new], `#/meetings` [open, new, contact], `#/contacts` [open],
`#/vault` [tab, open, new], `#/passwords` [open], `#/records` [open], `#/documents` [folder, upload],
`#/media` [upload], `#/memories` [open, new, file], `#/reminders` [tab, open],
`#/birthdays` [tab, date, open, new, celebrate + year],
`#/notifications`, `#/reports`, `#/search` [q], `#/profile`, `#/security`, `#/storage`, `#/trash`,
`#/settings` [tab].

Email action links (verification, password reset) use Firebase's hosted action handler on
`mypa-f610f.firebaseapp.com`.
