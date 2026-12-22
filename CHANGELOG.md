# Changelog

All notable changes to MY P.A. are recorded here. Versions follow semantic versioning.

## [1.3.2] — 2026-12-22

### Added
- **Update notice.** An open MY P.A. window now notices when a new version has been published
  (when you come back to it, and every 10 minutes) and shows "A new version of MY P.A. is ready"
  with a **Reload** button. It never reloads by itself, so nothing you are typing is lost.
- **Reload app** button on the "This page could not be loaded" screen. It downloads every file of
  the app again, so a window left open across an update no longer keeps failing on old files.
  "Try again" alone could not fix that, because it reused the copy already in memory.

## [1.3.1] — 2026-12-22

### Fixed
- The Birthdays page failed to open ("This page could not be loaded") when there was no birthday
  today, for example before the first birthday was added.

## [1.3.0] — 2026-12-22

### Added
- **Birthdays** (menu → Productivity → Birthdays): save a name and birthday (day and month; the
  year is optional and shows the age they turn). Birthdays repeat every year; 29 February falls on
  28 February in other years.
  - **Upcoming** list grouped by month, a **calendar** (click a day to add a birthday on it), and
    **All birthdays** with search and sorting. View, add, edit and delete (to the recycle bin).
  - **Reminders** per birthday: 1 week before, 1 day before, 1 hour before, 10 minutes before and
    when the birthday starts. The start is midnight by default, or the celebration time you set.
    Messages name the person and the age, e.g. "🎉 It’s Ama’s birthday today!".
  - **Mark as celebrated** on the page, in the Notifications centre and on the pop-up itself;
    it stops that year's remaining reminders.
  - Alerts use the existing reminder engine, so they also appear in Reminders → Coming up, the
    dashboard and Notifications, and have their own row in Settings → Notifications.
  - **Alerts while the app is closed** (optional, per device): an installed MY P.A. on Chrome or
    Edge can show birthday alerts while closed. The browser decides how often it checks, so these
    can come late; Safari, Firefox and iPhone don't support it.
  - Birthdays are included in Search, the recycle bin, the data export and account deletion.

## [1.2.0] — 2026-12-22

### Added
- **Forgot password on the lock screen.** It emails a reset link to the account's own address
  (shown masked, e.g. `se••••@gmail.com`) without signing out. After choosing a new password from
  the email, entering it on the lock screen unlocks the app. The vault master password is not
  affected. Resending is limited to once a minute.
- **Show/hide eye in every password field**: sign-in, registration, lock screen, password
  confirmations, change password, vault master password (unlock, create, change, recover),
  saved passwords, and secret fields in vault records. One shared component, so new password
  fields get it automatically.

### Changed
- The inactivity lock now survives a page reload or a new tab on the same device; before, reloading
  the page skipped the lock screen. Signing in again or signing out ends the lock.

### Fixed
- Passwords shown with the eye are read exactly as typed (they were trimmed while visible), and
  spell-check is off for them, so a visible password is never sent to a spelling service.
- A form opened from a link (for example "Add password") no longer reopens after unlocking the vault.
- Open windows close when the vault or the app locks and when you change page, so decrypted
  details never stay on screen.
- After the vault locks, the upload progress panel shows "Encrypted file" instead of a secret
  file's real name.

## [1.1.0] — 2026-12-17

### Added
- Install as an app on Windows, Mac, Linux, Android, iPhone and iPad: **Install app** button in the
  top bar, the account menu and the sign-in page, an "Install MY P.A. as an app" section in
  Settings → General, and step-by-step instructions for browsers without an install button
  (Safari, Firefox).
- App icons in PNG (192 px, 512 px, maskable for Android, 180 px for iPhone) and taskbar
  shortcuts to Schedule, Activities, Vault and Search.

## [1.0.0] — 2026-12-17

First release.

### Added
- Accounts: registration with enforced password policy, sign-in with "keep me signed in", email
  verification, password reset, change password and email, two-step verification (TOTP, when
  enabled for the project), inactivity lock screen, account export and deletion.
- Dashboard with live figures and customisable panels.
- My Schedule: day, week, month and agenda views; recurrence with end rules and skipped dates;
  per-item reminders; attachments; overlap warnings; completion per occurrence.
- My Activities: six statuses including derived Overdue, priority, progress, status history,
  archive, deadline warnings.
- Meetings & Engagements with contacts, decisions, outcomes, action items and follow-ups.
- Contacts directory with CSV import/export.
- Personal Vault (zero-knowledge, AES-256-GCM, PBKDF2 600k): password manager with history,
  generator and health checks; identity documents with expiry reminders; financial records;
  personal records from templates with custom fields; encrypted secret files; recovery key;
  master-password change; key rotation; auto-lock.
- Documents file manager and Media Library: folders, upload queue, signature checks, previews,
  thumbnails, bulk actions, favourites.
- Memories & History timeline with media and "on this day".
- Reminders engine, Notifications centre, browser notifications.
- Global search, reports with CSV export, storage management, recycle bin with retention,
  security log, settings (theme, notifications, categories, retention).
- Firestore security rules with per-user isolation, validation, quota accounting and an
  append-only audit log.
- Unit tests (68) and security-rule tests; documentation set.
