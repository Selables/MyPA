# MY P.A. — Personal Assistant

**Your Personal Life. Your Records. Your Digital Space.**

MY P.A. is a private, browser-based personal digital management system. Every account gets an
isolated workspace for its schedule, activities, meetings, contacts, files, media, memories and an
encrypted Personal Vault for passwords, identity documents, financial records and secret files.

- **Live app:** https://selables.github.io/MyPA/
- **Stack:** static HTML/CSS/JavaScript (ES modules, no build step) · Firebase Authentication ·
  Cloud Firestore · Web Crypto API · hosted on GitHub Pages

## Modules

| Module | What it does |
|---|---|
| Dashboard | Live summary of today: schedule, activities, deadlines, meetings, reminders, vault alerts, storage, recent files. Customisable panels. |
| My Schedule | Day, week and month calendars, agenda list, recurring items (daily/weekly/monthly/yearly with end rules and skipped dates), reminders, attachments, conflict warnings, history. |
| My Activities | Tasks with status (Not Started, Pending, In Progress, Completed, Cancelled, Overdue), priority, progress, deadline, status history, archive. |
| Meetings & Engagements | Meetings, appointments, events and engagements with participants (linked to Contacts), purpose, decisions, outcome, action items and follow-ups. |
| Contacts | Directory with groups, favourites, CSV import and export. |
| Personal Vault | Zero-knowledge encrypted store: identity documents (with expiry reminders), financial records, secret files, overview with security health. |
| Password Manager | Encrypted credentials, password history, generator, strength/reuse/age checks, timed clipboard clearing. |
| Personal Records | Encrypted records from templates (medical, emergency, vehicle, Wi-Fi, licence, membership, education, property, secure note, custom) with custom fields. |
| Documents | File manager: folders and sub-folders, upload with drag and drop, rename, move, copy, download, bulk actions, search, filter, sort, preview, properties. |
| Media Library | Photos, videos and audio grouped by month, favourites, viewer, turn media into memories. |
| Memories & History | Timeline of life events grouped by year and month, "on this day", people, places, moods, attached media, archive. |
| Reminders & Notifications | Custom and automatic reminders (schedule, deadlines, follow-ups, document expiry, password age, birthdays), snooze, repeat, in-app and browser notifications. |
| Birthdays | Yearly birthday calendar (year optional), upcoming list, reminders a week, a day, an hour or 10 minutes before and when it starts, "mark as celebrated", optional alerts while the installed app is closed. |
| Search | One search across the whole workspace; vault titles only while the vault is unlocked; secret values are never searched. |
| Reports | Productivity and activity reports for 7/30/90 days, month, year; CSV export and print. |
| Storage, Recycle Bin | Quota, usage by type, largest files, clean-up; deleted items kept for a configurable retention period. |
| Profile, Security & Privacy, Settings | Profile photo and regional formats, password change, email verification, two-step verification (TOTP), app and vault lock timers, vault key management, security log, data export, account deletion. |

## Install as an app (desktop and phone)

MY P.A. installs straight from the browser. There is no separate download: the installed app is
the same private site in its own window, with its own icon, and it updates itself.

| Device | How |
|---|---|
| Windows, Mac, Linux — Chrome or Edge | Click **Install app** in the top bar (or Settings → General), or the install icon in the address bar. MY P.A. gets its own window plus desktop, Start menu/Dock and taskbar icons. Right-click the taskbar icon for shortcuts to Schedule, Activities, Vault and Search. |
| Mac — Safari | File → **Add to Dock**. |
| Android — Chrome | **Install app** button, or ⋮ menu → **Install app**. |
| iPhone / iPad — Safari | Share → **Add to Home Screen**. |

The app needs an internet connection: nothing is cached on the device, so no personal data is
left behind in offline storage. When a new version is published, an open window shows "A new
version of MY P.A. is ready" with a **Reload** button.

## Quick start (local)

No build tools are needed. Any static web server works:

```powershell
cd "C:\Users\HP\Desktop\My P.A"
python -m http.server 5180 --bind 127.0.0.1
```

Then open http://localhost:5180/. `localhost` is an authorised domain of the Firebase project.
See [INSTALLATION_GUIDE.md](INSTALLATION_GUIDE.md) to connect your own Firebase project.

## Tests

- **Unit tests** (crypto, recurrence, validation, escaping, CSV, file checks, ZIP): serve the folder and
  open http://localhost:5180/tests/unit.html. 100 tests, all passing at release.
- **Security-rule tests**: `powershell -ExecutionPolicy Bypass -File tests\rules-anonymous.ps1`
  checks that signed-out access is refused. Cross-account tests are listed in [SECURITY.md](SECURITY.md#tests).

## Project layout

```
index.html               app shell (Content-Security-Policy, fonts, module entry)
sw.js                    service worker: notification clicks and closed-app birthday alerts, no caching
manifest.webmanifest     install metadata
firestore.rules          database security rules (publish in the Firebase console)
assets/css/app.css       design system and layout (light and dark)
assets/js/config.js      Firebase web config and app limits
assets/js/app.js         router, shell, sign-in state, lock screen, notifications
assets/js/core/          firebase, store, crypto (vault), files, reminders, audit, bin, install, time, ui, utils, zip
assets/js/pages/         one module per screen
tests/                   unit tests and rule tests
```

## Documentation

- [PROJECT_ARCHITECTURE.md](PROJECT_ARCHITECTURE.md) — how the app is put together
- [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) — collections, fields and rules
- [SECURITY.md](SECURITY.md) — threat model, vault cryptography, isolation, tests, limits
- [API_DOCUMENTATION.md](API_DOCUMENTATION.md) — data access layer and module APIs
- [INSTALLATION_GUIDE.md](INSTALLATION_GUIDE.md) — set up your own copy
- [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md) — publish to GitHub Pages
- [CHANGELOG.md](CHANGELOG.md)

## Known limitations (free Spark plan)

- **Reminders run in the browser.** They fire while MY P.A. is open in a tab on any of your
  devices. Missed reminders from the last 48 hours are shown as "missed" the next time you open it.
  There are no email, SMS or push notifications while every tab is closed (that needs a paid server
  component). The one exception is birthdays: an installed app on Chrome or Edge can show them
  while closed, if you turn that on (the browser decides when it checks, so they can come late).
- **Files are stored in Firestore** in 900 KB pieces, because Cloud Storage needs a paid plan.
  Google encrypts all stored data at rest; secret files in the vault are additionally encrypted on
  your device. Limits: 50 MB per file, 100 MB per account by default.
- **No server-side malware scanning.** Uploads are restricted to an allow-list of types and checked
  by their file signature; HTML, SVG and executables are refused.
- **Two-step verification** needs TOTP to be enabled for the Firebase project (Identity Platform).
  Until then the app says so instead of pretending.
- **Backups** are not automatic on the free plan. Use Settings → Data & privacy → Export.
