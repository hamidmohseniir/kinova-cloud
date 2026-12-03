# API: Settings and Backups

Base path: `/api/v1`. Envelope and error conventions are in [API conventions](./README.md).
All endpoints here require an administrator session (`admin_accounts` row), not merely the
family role `admin`.

> Timestamp formats, `x-kinova-reauth`, and audit behavior are described in
> [Security architecture](../security/architecture.md).

## Settings

Settings live in `system_settings`, are seeded from a fixed catalog on first use, and are
grouped by domain. Every write records a `setting_history` row and an audit entry
(`settings.change`), with severity `warning` for settings marked sensitive.

Setting object:

```json
{
  "key": "messaging.maxMessageBytes",
  "group": "messaging",
  "title": "Maximum message size (bytes)",
  "description": "Upper bound for a single encrypted message payload.",
  "control": "number",
  "options": null,
  "min": 1024,
  "max": 1048576,
  "unit": "bytes",
  "sensitive": false,
  "defaultValue": 65536,
  "value": 65536,
  "updatedAt": "2026-12-03T12:00:00.000Z",
  "updatedByUserId": "9c31..."
}
```

`control` is `toggle`, `select`, `number`, or `text`.

### Catalog

| Key | Group | Control | Default | Bounds | Used at runtime |
| --- | --- | --- | --- | --- | --- |
| `general.appName` | general | text | `"Kinova Family"` | max 200 chars | no |
| `general.timezone` | general | text | `"Asia/Tehran"` | max 200 chars | no |
| `membership.inviteTtlHours` | membership | number | 24 | 1–720 | yes |
| `membership.maxUses` | membership | number | 1 | 1–50 | yes |
| `devices.maxPerMember` | devices | number | 5 | 1–20 | yes |
| `devices.sessionTtlDays` | devices | number | 30 | 1–365 | no |
| `security.reauthTtlMinutes` | security | number | 5 | 1–30 | yes |
| `security.failedLoginLimit` | security | number | 8 | 3–20 | yes |
| `encryption.mode` | encryption | select | `managed` | `managed` \| `e2ee` | yes |
| `messaging.maxMessageBytes` | messaging | number | 65536 | 1024–1048576 | yes |
| `messaging.receipts` | messaging | toggle | `true` | — | yes |
| `files.maxUploadMb` | files | number | 250 | 1–2048 | yes |
| `files.retentionDays` | files | number | 0 | 0–3650 | no |
| `backup.keepCopies` | backup | number | 7 | 1–90 | yes |
| `backup.includeKeyRecords` | backup | toggle | `true` | — | no |
| `retention.auditDays` | retention | number | 365 | 30–3650 | no |
| `cleanup.orphanAgeHours` | cleanup | number | 24 | 1–720 | yes |
| `transfer.chunkSizeMb` | transfer | number | 8 | 1–64 | yes |
| `notifications.auditDigest` | notifications | toggle | `false` | — | no |
| `quota.perMemberGb` | quota | number | 3 | 1–100 | no |
| `quota.warnPercent` | quota | number | 85 | 50–99 | yes |
| `monitoring.probeIntervalMinutes` | monitoring | number | 15 | 1–1440 | no |
| `audit.exportMaxRows` | monitoring | number | 10000 | 100–100000 | yes |

The catalog has 23 entries, and `catalogVersion` reports that count.

Rows marked "no" are stored and validated but not read by any handler. Notably:

- `devices.sessionTtlDays` does not affect tokens; refresh-token lifetime comes from the
  `KINOVA_REFRESH_TTL_SECONDS` environment variable (default 2592000 seconds).
- `files.retentionDays` and `retention.auditDays` have no cleanup job; nothing deletes files or
  audit entries by age.
- `backup.includeKeyRecords` is stored but `POST /backups/run` decides content only from
  `scope`.
- `monitoring.probeIntervalMinutes` has no scheduler to consume it.
- `notifications.auditDigest` has no mail transport.

**Limitation:** there is no per-setting "reset to default" endpoint.

### `GET /api/v1/settings`

Administrator. Seeds missing keys, then returns every setting with grouping.

```json
{
  "success": true,
  "data": {
    "items": [ { "...": "setting object" } ],
    "groups": [ { "group": "messaging", "items": [ { "...": "setting object" } ] } ],
    "catalogVersion": 23
  }
}
```

`items` is ordered by group then key; `groups` preserves the same order.

### `PATCH /api/v1/settings/:key`

Administrator. Updates one setting.

```json
{ "value": 1048576 }
```

Validation by control type: toggle requires a boolean, number requires a finite number within
`min`/`max`, select requires one of `options`, text requires a string of at most 200
characters. All failures return `400 validation_error`.

- `encryption.mode` cannot be changed here: `400 dedicated_endpoint_required`.
- Unknown key: `404 unknown_setting`.

Returns the updated setting object.

### `PATCH /api/v1/settings`

Administrator. Bulk update.

```json
{
  "settings": {
    "messaging.receipts": false,
    "quota.warnPercent": 90
  }
}
```

- `settings` must be an object with 1–50 entries (`400 validation_error` otherwise).
- Any presence of `encryption.mode` rejects the whole request with
  `400 dedicated_endpoint_required`.
- Unknown key: `400 unknown_setting` (note the status differs from the single-key endpoint).
- Validation runs for every entry before anything is written, so the batch is all-or-nothing.

Returns `{ "updated": ["messaging.receipts", "quota.warnPercent"] }`.

### `GET /api/v1/settings/:key/history`

Administrator. Returns up to 100 history rows for the key, newest first. An unknown key
returns an empty list rather than `404`.

```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "h001...",
        "key": "quota.warnPercent",
        "from": 85,
        "to": 90,
        "actorUserId": "9c31...",
        "at": "2026-12-03T12:00:00.000Z"
      }
    ]
  }
}
```

`from` is `null` when the prior value could not be parsed.

### `POST /api/v1/settings/encryption-mode`

Administrator, **plus** `x-kinova-reauth`. This is the only way to change the encryption mode.

```json
{ "mode": "e2ee", "reason": "Family decision after the privacy review" }
```

- `mode` must be `managed` or `e2ee` (`400 validation_error`).
- `reason` must be 10–500 characters after trimming (`400 validation_error`).
- Choosing the current mode returns `{ "mode": "e2ee", "changed": false }` and writes nothing.

On change the server updates the setting, writes `setting_history` and
`encryption_mode_history`, and appends a `critical` `encryption.change` audit entry.

```json
{ "success": true, "data": { "mode": "e2ee", "changed": true, "previousMode": "managed" } }
```

The change applies to **new** messages and files. Existing content keeps the mode recorded on
its own row, so a conversation can hold both modes.

**Limitation:** there is no endpoint to read `encryption_mode_history` and no endpoint to
per-conversation override the mode. Flipping the mode to `e2ee` also means administrators can
no longer use the admin-access endpoints for new content.

## Backups

Backups are manual only. Every response that reports scheduling includes
`"scheduleRunner": false`, and no cron trigger or queue exists to run jobs.

Backup scopes: `settings`, `members`, `devices`, `conversations`, `audit`, `keys`, `files`.
Each scope maps to fixed export queries over specific columns; for example `settings` exports
`system_settings`, `members` exports `users` and `family_members`, and `files` exports
`attachments` and `storage_objects` metadata (never file bytes).

Backup job object:

```json
{
  "id": "b001...",
  "mode": "manual",
  "status": "success",
  "startedAt": "2026-12-03T12:00:00.000Z",
  "finishedAt": "2026-12-03T12:00:04.000Z",
  "destinationProviderId": "sp-google-drive",
  "sizeBytes": 4812,
  "checksum": "<64 hex>",
  "error": null,
  "scope": ["settings", "members", "devices"],
  "createdByUserId": "9c31...",
  "versions": [
    {
      "id": "v001...",
      "version": 4,
      "storageKey": "<provider object id>",
      "sizeBytes": 4812,
      "checksum": "<64 hex>",
      "createdAt": "2026-12-03T12:00:04.000Z",
      "verifiedAt": null
    }
  ]
}
```

Storage format: a JSON document `{ format: "kinova-backup", version: 1, createdAt, scope, tables }`
is serialized, encrypted with AES-GCM using `KINOVA_BACKUP_KEY`, and uploaded as
`kinova-backup-<timestamp>.enc` to the destination provider. `checksum` is the SHA-256 of the
encrypted object. The key never leaves the Worker environment.

### `GET /api/v1/backups`

Administrator. Returns the 50 most recent jobs (newest first), each with its versions, plus
the stored policy.

```json
{
  "success": true,
  "data": {
    "backupKeyConfigured": true,
    "scheduleRunner": false,
    "jobs": [ { "...": "backup job object" } ],
    "policy": {
      "scheduleCron": null,
      "scope": ["settings", "members", "devices"],
      "destinationProviderId": "sp-google-drive",
      "keepCopies": 7,
      "includeSettings": true,
      "updatedAt": "2026-12-03T12:00:00.000Z",
      "updatedByUserId": "9c31..."
    }
  }
}
```

`policy` is `null` until it has been written once. The versions array is built from the 200
latest versions overall, so very old jobs may show an empty `versions` list.

### `POST /api/v1/backups/run`

Administrator. Runs one backup synchronously.

```json
{
  "scope": ["settings", "members", "devices"],
  "destinationProviderId": "sp-google-drive"
}
```

Both fields are optional: `scope` defaults to `["settings", "members", "devices"]`, and the
destination defaults to the default provider.

- Missing `KINOVA_BACKUP_KEY`: `503 backup_key_missing`. Plaintext exports are never written.
- Unknown scope entry: `400 validation_error`.
- Destination unknown: `404 provider_not_found`; not connected: `409 provider_not_connected`;
  credentials missing: `503 storage_not_configured`.

Response `201`:

```json
{
  "success": true,
  "data": {
    "jobId": "b001...",
    "status": "success",
    "version": 4,
    "checksum": "<64 hex>",
    "sizeBytes": 4812,
    "destinationProviderId": "sp-google-drive",
    "scope": ["settings", "members", "devices"]
  }
}
```

`version` is a global counter across all jobs. After a successful write, versions beyond
`backup.keepCopies` (default 7, clamped to 1–90) are deleted from the provider (best effort)
along with their job rows. Failures mark the job `failed` with the error name, append a
`warning` `backup.run` audit entry, and return the original `ApiError` or
`502 backup_failed`.

**Limitation:** the Worker holds the whole encrypted backup in memory; there is no streaming
and no chunked upload. A job that fails during the provider upload leaves the `failed` row
behind.

### `GET /api/v1/backups/:id`

Administrator. Returns one job with all of its versions. The top-level `checksum` is the job
checksum, falling back to the newest version checksum. Unknown id: `404 not_found`.

### `POST /api/v1/backups/:id/verify`

Administrator. Downloads the newest version, recomputes SHA-256, and compares it with the
recorded checksum. On success it sets `verified_at` and appends an `info` audit entry; on
mismatch it appends a `critical` entry.

```json
{
  "success": true,
  "data": {
    "valid": true,
    "checksum": "<64 hex>",
    "expectedChecksum": "<64 hex>",
    "verifiedAt": "2026-12-03T12:05:00.000Z"
  }
}
```

Errors: `409 no_version`, `413 backup_too_large` (object above 25 MiB),
`409 backup_destination_missing`, `502 backup_download_failed`,
`503 storage_not_configured`.

Verify checks the encrypted object only; it does not decrypt or validate the inner document.

### `GET /api/v1/backups/policy`

Administrator. Returns `{ policy, scheduleRunner: false }`; `policy` is `null` when never set.

### `PUT /api/v1/backups/policy`

Administrator. Upserts the single policy row (`id = 'default'`).

```json
{
  "scope": ["settings", "members", "devices", "audit"],
  "keepCopies": 14,
  "scheduleCron": "0 3 * * *",
  "destinationProviderId": "sp-cloudflare-r2",
  "includeSettings": true
}
```

| Field | Rule |
| --- | --- |
| `scope` | non-empty array of known scopes; defaults to `["settings", "members", "devices"]` |
| `keepCopies` | integer 1–90; defaults to 7 |
| `scheduleCron` | optional five-field cron expression (`^\S+\s+\S+\s+\S+\s+\S+\s+\S+$`) or `null` |
| `destinationProviderId` | optional; must exist (`404`) and be connected (`409`) |
| `includeSettings` | boolean, default `true` |

Returns `{ "updated": true, "scheduleRunner": false }`. Appends a `warning`
`backup.policy_update` audit entry.

**Limitation:** `scheduleCron` is validated and stored but never executed. `scope` and
`keepCopies` in the policy are also not applied automatically; `POST /backups/run` uses its
own request values and reads `backup.keepCopies` from settings, not from the policy.
`includeSettings` is persisted but not consumed by any handler. Creating a backup never
touches the policy.

### `POST /api/v1/backups/:id/restore/preview`

Administrator, no reauth. Validates and decrypts the newest version and diffs the settings it
contains against the live values.

```json
{
  "success": true,
  "data": {
    "backupVersion": 1,
    "createdAt": "2026-12-03T12:00:00.000Z",
    "scope": ["settings", "members", "devices"],
    "counts": { "system_settings": 23, "users": 4, "family_members": 4, "devices": 5, "device_keys": 5 },
    "settingsChanges": [
      { "key": "quota.warnPercent", "current": 85, "backup": 90 }
    ],
    "restorableScopes": ["settings"],
    "unsupportedScopeNote": "Only settings are restored through this API. Full data restore uses D1 Time Travel in the Cloudflare dashboard."
  }
}
```

`settingsChanges` is capped at 200 entries and only covers keys present in the catalog.

Errors: `409 no_version`, `503 backup_key_missing`,
`413 backup_too_large`, `409 backup_destination_missing`, `502 backup_download_failed`,
`503 storage_not_configured`, `422 backup_checksum_mismatch`, `422 backup_corrupt`,
`422 backup_invalid_format`, `409 backup_version_incompatible`.

### `POST /api/v1/backups/:id/restore`

Administrator, **plus** `x-kinova-reauth`. Restores settings only.

```json
{
  "reason": "Rolling back the failed quota change",
  "confirmation": "RESTORE",
  "scope": ["settings"]
}
```

- `reason` is 10–500 characters.
- `confirmation` must be exactly `"RESTORE"` (`400 confirmation_required`).
- `scope` defaults to `["settings"]`; any other scope yields
  `422 restore_scope_unsupported`.

Each backed-up setting is validated against the catalog before being applied; unknown or
invalid keys are skipped. Unchanged values are skipped. Every applied key gets a
`setting_history` row. Returns:

```json
{ "success": true, "data": { "restored": true, "appliedSettings": ["quota.warnPercent"], "scope": ["settings"] } }
```

Appends a `critical` `backup.restore` audit entry and a `critical` `system_events` row of type
`backup.restored`.

**Limitation:** members, devices, conversations, audit logs, keys, and files can be exported but
**not** restored through the API. Those scopes require D1 Time Travel or a manual import. There
is also no endpoint to restore a specific older version; the newest version of the job is used.

### `DELETE /api/v1/backups/:id`

Administrator. Deletes every provider object for the job (best effort), then deletes its
version and job rows. Returns `{ "deleted": true }` and appends a `warning` `backup.delete`
audit entry. Unknown id: `404 not_found`.

**Limitation:** the backup key itself is provisioned only as a Worker secret; there is no
endpoint to rotate it or to test that a stored backup decrypts. Losing `KINOVA_BACKUP_KEY`
makes existing backups unusable.