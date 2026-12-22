# Project architecture

## Overview

MY P.A. is a single-page application made of plain ES modules served as static files. There is no
application server: the browser talks directly to Firebase Authentication and Cloud Firestore, and
**Firestore security rules are the server-side enforcement layer** for identity, isolation,
validation and quota.

```
 Browser (GitHub Pages origin)                                Google Firebase (project mypa-f610f)
 ┌──────────────────────────────────────────────┐            ┌─────────────────────────────────────┐
 │ index.html + CSP                             │   HTTPS    │ Firebase Authentication             │
 │ app.js  ── router, shell, session, lock      │──────────▶ │  email/password (scrypt hashing),   │
 │ pages/* ── one module per screen             │            │  email verification, reset, TOTP MFA │
 │ core/store.js ── live Firestore listeners    │   HTTPS /  │ Cloud Firestore (europe-west1)      │
 │ core/files.js ── chunked upload/download     │  WebChannel│  users/{uid}/...  (rules-enforced)  │
 │ core/crypto.js ── vault (Web Crypto)         │──────────▶ │  quotas/{uid}     (admin-only write)│
 │ core/reminders.js ── reminder engine         │            └─────────────────────────────────────┘
 │ sw.js ── notification clicks                 │
 └──────────────────────────────────────────────┘
```

## Layers

| Layer | Files | Responsibility |
|---|---|---|
| Shell | `index.html`, `assets/js/theme-boot.js`, `assets/css/app.css` | Content-Security-Policy, theme before first paint, design system, responsive layout. |
| App | `assets/js/app.js` | Auth state, hash router (`#/page?query`), sidebar/topbar, notification bell, global search shortcut (Ctrl+K), inactivity lock, service-worker registration. |
| Pages | `assets/js/pages/*.js` | Each exports `render(ctx)`; may return a cleanup function. Pages are lazy-loaded with dynamic `import()`. |
| Core services | `assets/js/core/*.js` | Data access, crypto, files, reminders, audit, recycle bin, time zones, UI primitives. |
| Rules | `firestore.rules` | Ownership, schema/size validation, quota accounting, append-only audit. |

### The page contract

```js
export async function render(ctx) {
  // ctx.root          element to render into
  // ctx.params        query parameters of the current hash
  // ctx.navigate(h)   go to another route
  // ctx.setQuery(p)   update the query string without re-rendering
  // ctx.watch(names, fn)  re-run fn when those collections change (auto-unsubscribed)
  // ctx.onCleanup(fn) register teardown
  // ctx.actions({...})    delegated click handlers for [data-action] elements
}
```

### Rendering and XSS safety

All markup is produced by the `html` tagged template in `core/utils.js`. Every interpolated value is
HTML-escaped unless it is explicitly wrapped in `raw()`, which is used only for markup the app itself
produced (icons, nested `html` results, highlighted search snippets that were escaped first). User
links pass through `safeHref()` (only `http`, `https`, `mailto`, `tel`). The CSP forbids inline
scripts, plugins and foreign frames.

### Data flow

1. On sign-in, `store.start(uid)` opens a real-time listener per collection under `users/{uid}`
   and on `meta/usage`, `meta/vault` and `quotas/{uid}`.
2. Pages read from the in-memory cache (`store.all`, `store.get`) and subscribe with `ctx.watch`.
3. Writes go through `store.create/update/softDelete/restore/destroy`, which add `createdAt` /
   `updatedAt` server timestamps. The listener then updates every open view.
4. Deleting moves a record to the recycle bin (`deletedAt`); `core/bin.js` restores or purges, and
   purges anything older than the retention period when the app starts.

### Files

`core/files.js` validates each upload (type allow-list, signature sniffing, 50 MB limit, quota),
creates the file document **and** increments `meta/usage` in one batch (the rules require the
pair), then writes the content in 900 KiB chunk documents, 8 per batch, and marks the file
`ready`. Images get a small WebP thumbnail (not for vault files). Downloads reassemble chunks into a
`Blob` URL that is revoked after use; nothing is ever reachable by a public URL.

Vault files use a random per-file AES-256-GCM key wrapped by the vault data key; each chunk and
the file's name/type are encrypted before upload.

### Personal Vault

See [SECURITY.md](SECURITY.md#personal-vault-cryptography). The vault is unlocked in memory only:
the data key lives in a non-extractable `CryptoKey` and decrypted entries in a module-level cache,
both cleared on lock, sign-out, inactivity timeout, or when the tab is hidden for longer than the
lock time.

### Reminders

`core/reminders.js` ticks every 30 seconds while the app is open. It computes due items from
schedules (including recurrences), activity deadlines, meeting reminders and follow-ups, custom
reminders, birthdays (`core/birthdays.js`) and — only while the vault is unlocked — document expiry
and password age. Each firing is written as a notification with a deterministic id, so two open tabs
or devices never duplicate it. Browser notifications are shown through the service worker when
permitted.

Birthdays can also alert while the app is closed, on devices where the user turns it on: the page
keeps the next 8 days of birthday alerts in IndexedDB, and the service worker of an installed app
on Chrome or Edge shows any that came due when the browser wakes it (Periodic Background Sync,
at the browser's discretion). The service worker stays silent while a MY P.A. window is open, and
the page and the worker share a "shown" list so an alert never pops up twice.

### Time zones

`core/time.js` stores instants as epoch milliseconds and all-day dates as `YYYY-MM-DD` keys, and
converts using the profile time zone via `Intl.DateTimeFormat`, so recurrences and DST changes are
correct regardless of the device's zone.

## Why this shape

- **No server to run or patch.** Everything sensitive is enforced by Firebase Auth and rules.
- **Free hosting.** GitHub Pages + Firebase Spark plan.
- **Zero-knowledge vault.** Encryption happens in the browser, so the backend never sees vault
  plaintext or keys.
- **No build step.** The source you read is the code that runs, which keeps review simple.
