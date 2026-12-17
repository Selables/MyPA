# Changelog

All notable changes to MY P.A. are recorded here. Versions follow semantic versioning.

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
