# Database schema

MY P.A. uses **Cloud Firestore** (Native mode, location `europe-west1`) in Firebase project
`mypa-f610f`. All personal data lives under one document per account, `users/{uid}`, and its
sub-collections. The security rules in [`firestore.rules`](firestore.rules) only let the signed-in
owner of `{uid}` read or write anything below it.

Conventions

- Every record has `createdAt` and `updatedAt` (server timestamps) and `deletedAt` (`null`, or the
  time it was moved to the recycle bin).
- Instants are epoch milliseconds (`number`); all-day dates are `YYYY-MM-DD` strings.
- `attachments` are arrays of file ids from `users/{uid}/files`.
- Ids are Firestore auto-ids.

```
users/{uid}                         profile and preferences
  ├─ schedules/{id}                 calendar items
  ├─ activities/{id}                tasks
  ├─ meetings/{id}                  meetings & engagements
  ├─ contacts/{id}                  people
  ├─ memories/{id}                  timeline entries
  ├─ reminders/{id}                 custom reminders
  ├─ notifications/{id}             in-app notifications
  ├─ folders/{id}                   document folders
  ├─ files/{id}                     file metadata
  │    └─ chunks/{index}            file content, 900 KiB per document
  ├─ vault/{id}                     encrypted vault entries
  ├─ meta/usage                     storage counter (quota enforcement)
  ├─ meta/vault                     vault key material (wrapped keys only)
  └─ audit/{id}                     append-only security log
quotas/{uid}                        storage quota override (written by an administrator only)
```

## `users/{uid}`

| Field | Type | Notes |
|---|---|---|
| `displayName` | string ≤ 120 | |
| `email` | string ≤ 320 | Mirrors the Firebase Auth email. |
| `photo` | string ≤ 200 000 | WebP/JPEG data URL, 256 px. |
| `status` | `'active'` \| `'deleting'` | `deleting` unlocks bulk deletion during account deletion. |
| `prefs` | map | `theme`, `timezone` (IANA name), `dateFormat`, `timeFormat`, `weekStart`, `appLockMinutes`, `vaultLockMinutes`, `retentionDays`, `defaultReminderMinutes`, `activityLeadMinutes`, `hiddenWidgets[]`, `categories{module: string[]}`, `notify{type: {inApp, browser}}`. |
| `createdAt`, `updatedAt` | timestamp | |

Rule: only these keys are accepted.

## Records

### `schedules/{id}`
`title` (≤200, required), `category`, `priority` (`low|medium|high|urgent`), `status`
(`scheduled|completed|cancelled`), `allDay` (bool), `start`, `end` (ms), `location`,
`description` (≤5000), `recurrence` (`null` or `{freq: daily|weekly|monthly|yearly, interval,
days[] (weekly, 0=Sun), until (YYYY-MM-DD) | count}`), `exceptions[]` (skipped occurrence dates),
`doneDates[]` (completed occurrence dates), `reminders[]` (minutes before start), `attachments[]`,
`completedAt`.

### `activities/{id}`
`title`, `description`, `category`, `priority`, `status` (`not_started|pending|in_progress|completed|cancelled`
— *Overdue* is derived when the deadline passes), `progress` (0–100), `startDate` (YYYY-MM-DD),
`deadline` (ms), `notes`, `attachments[]`, `archived` (bool), `completedAt`, `history[]`
(`{at, status, progress, note}`, last 60).

### `meetings/{id}`
`title`, `kind` (Meeting, Appointment, Event, Engagement, Call, Interview, Other), `status`
(`scheduled|completed|cancelled|postponed`), `purpose`, `start`, `end`, `location`, `contactIds[]`,
`participants` (free text), `notes`, `decisions`, `outcome`, `actionItems[]` (`{text, done}`),
`followUpDate`, `followUpDone`, `reminders[]`, `attachments[]`.

### `contacts/{id}`
`name` (≤120, required), `group`, `email`, `phone`, `organization`, `role`, `address`, `website`,
`tags[]`, `notes`, `favorite`.

### `memories/{id}`
`title`, `date`, `endDate`, `category`, `location`, `people`, `description` (≤20 000), `mood`,
`tags[]`, `attachments[]` (≤100), `favorite`, `archived`.

### `reminders/{id}`
`title`, `dueAt` (ms), `repeat` (`none|daily|weekly|monthly|yearly`), `type` (`custom|important`),
`notes`, `status` (`active|done`), `snoozedUntil`, `completedAt`.

### `birthdays/{id}`
`name` (≤120, required), `day` (1–31, valid for the month; 29 allowed in February), `month` (1–12),
`year` (1900–current year, or `null` when unknown), `relationship` (≤40), `time` (`HH:MM`, when the
celebration starts; `00:00` by default), `alerts[]` (minutes before the start: 10080, 1440, 60, 10, 0;
≤8), `notes` (≤2000), `celebratedYears[]` (≤30). The rules check the date and the year range.
Alert notifications use the id `b_{birthdayId}_{year}_{minutesBefore}`.

### `notifications/{id}`
`title` (≤200), `body` (≤500), `type` (schedule, meeting, deadline, overdue, followup, custom,
expiry, important, birthday, password, system), `sourceKind`, `sourceId`, `link` (in-app hash route), `read`, `missed` (fired while the app was closed), `at`. The id is derived from the
event (e.g. `s_{scheduleId}_{occurrenceStart}_{minutesBefore}`) so repeated checks never duplicate it.
Vault-related notifications never contain item titles.

### `folders/{id}`
`name` (≤120), `parentId` (folder id or `null` for the root).

Rule for all records: owner only, ≤ 60 fields, required title/name present and within length.

## Files

### `files/{id}`
| Field | Type | Notes |
|---|---|---|
| `name` | string ≤ 200 | For vault files always `"Encrypted file"`; the real name is in `metaCt`. |
| `ext`, `mime` | string | From the allow-list in `core/files.js`. |
| `kind` | `image|video|audio|document|vault` | |
| `size` | int, 1 … 52 428 800 | Bytes; immutable after creation. |
| `chunkCount` | int | Must equal ⌈size / 921 600⌉ (checked by rules). |
| `status` | `uploading` → `ready` | Only that transition is allowed. |
| `vault` | bool | Immutable. |
| `folderId` | id \| null | Always `null` for vault files. |
| `ownerEntry` | id \| null | Vault entry the file is attached to. |
| `description`, `tags[]`, `favorite` | | Not used for vault files. |
| `thumb` | string ≤ 80 000 | WebP data URL for images; never for vault files. |
| `width`, `height`, `duration` | number | Media metadata, when available. |
| `keyIv`, `keyCt`, `kv` | bytes, bytes, int | Vault files: per-file key wrapped by the vault key, and key version. |
| `metaIv`, `metaCt` | bytes | Vault files: encrypted `{name, ext, mime, kind}`. |

### `files/{id}/chunks/{index}`
`i` (int, equals the document id), `d` (bytes ≤ 921 616), `iv` (bytes, 12 — vault files only).
Chunks can be created only while the parent file is `uploading` and `i < chunkCount`.

### `meta/usage`
`bytes` (int ≥ 0), `files` (int), `lastFile` (file id), `op` (`add|remove`).

The rules accept a file **create** only in the same atomic write as a usage update with
`op: 'add'`, `lastFile` = that file and `bytes` increased by exactly its size, staying within the
quota. A file **delete** must likewise be paired with `op: 'remove'` and the exact decrease.

### `quotas/{uid}`
`bytes` (int). Read-only for the owner; set by an administrator in the Firebase console to raise
a user's quota above the 100 MiB default.

## Vault

### `vault/{id}`
| Field | Visible to the server | Notes |
|---|---|---|
| `kind` | yes | `credential`, `record`, `identity` or `financial`. |
| `iv` | yes | 12 random bytes. |
| `ct` | yes (ciphertext) | AES-256-GCM of the JSON entry; ≤ 512 KiB. |
| `kv` | yes | Key version used. |
| `createdAt`, `updatedAt`, `deletedAt` | yes | |

Everything else — title, username, password, URL, notes, document numbers, expiry dates, custom
fields, password history — is inside `ct`.

### `meta/vault`
`v`, `cipher` (`AES-256-GCM`), `kdf` (`PBKDF2-HMAC-SHA256`), `iter` (≥ 100 000; 600 000 used),
`salt` (16 bytes), `wIv`, `wCt` (data key wrapped by the master-password key), `rSalt`, `rIter`
(210 000), `rIv`, `rCt` (data key wrapped by the recovery-key key), `keyVersion`, `createdAt`,
`passwordChangedAt`, `recoveryCreatedAt`, `rotatedAt`, `history[]` (`{version, at, reason}`).
No password, recovery key or unwrapped key is ever stored.

## `audit/{id}`
`action` (≤60, e.g. `auth.signed_in`, `vault.unlocked`, `vault.secret_revealed`), `target`,
`targetId`, `meta` (only `count`, `kind`, `method`, `reason`, `version`, `bytes`, `status`),
`device` (coarse browser/OS label), `at` (must equal the server time). Create-only; it can be
deleted only while the account is being deleted. Secret values are never written here.

## Indexes

No composite indexes are needed: the app reads whole per-user collections through listeners and
filters and sorts in the browser.
