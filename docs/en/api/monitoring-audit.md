# API: Monitoring and Audit

Base path: `/api/v1`. Envelope and error conventions are in [API conventions](./README.md).
Every endpoint in this document requires an administrator session; a family role of `admin`
is not sufficient.

The data sources are the worker's own D1 tables: `system_events`, `api_errors`,
`admin_access_logs`, `login_history`, `storage_providers`, `backup_jobs`, and `audit_logs`.
No external metrics, logging, or alerting service is involved; see
[Cloudflare deployment](../deployment/cloudflare.md) for what the platform provides outside
the API.

## `GET /api/v1/monitoring/summary`

One call returns counters, a live storage probe, provider states, the latest backup, recent
system events, and a 15-minute failed-login count.

```json
{
  "success": true,
  "data": {
    "generatedAt": "2026-12-03T12:00:00.000Z",
    "database": { "status": "ok" },
    "members": { "active": 4, "invited": 1, "suspended": 0 },
    "devices": { "active": 5, "revoked": 1 },
    "sessions": { "active": 3 },
    "conversations": { "active": 2 },
    "messages": { "total": 128, "managed": 120, "e2ee": 8, "last24h": 14 },
    "attachments": { "stored": 9, "last24h": 2, "storedBytes": 52428800 },
    "audit": { "last24h": 64 },
    "auth": { "failedLoginsLast24h": 2 },
    "errors": { "last24h": 11, "lastHour": 1 },
    "storage": {
      "status": "ok",
      "providerId": "sp-google-drive",
      "limitBytes": 16000000000,
      "usageBytes": 200000000,
      "remainingBytes": 15800000000,
      "usedPercent": 1.3,
      "warningLevel": "ok",
      "checkedAt": "2026-12-03T12:00:00.000Z"
    },
    "providers": [ { "...": "provider object" } ],
    "lastBackup": {
      "id": "b001...",
      "status": "success",
      "startedAt": "2026-12-03T03:00:00.000Z",
      "finishedAt": "2026-12-03T03:00:04.000Z",
      "error": null
    },
    "recentEvents": [
      { "id": "e001...", "type": "backup.restored", "severity": "critical", "detail": {}, "createdAt": "2026-12-03T11:00:00.000Z" }
    ],
    "failedLogins15m": 0
  }
}
```

Notes on the values:

- `messages.total`, `managed`, `e2ee`, and `last24h` exclude soft-deleted messages.
- `attachments.stored` counts `stored` plus `archived` rows; `storedBytes` is the sum of their
  recorded `size_bytes`, which is the ciphertext size.
- `sessions.active` counts unrevoked sessions whose access token has not yet expired, so it
  undercounts sessions that are only refreshable.
- `database.status` is the literal `"ok"`; there is no real health probe behind it.
- `errors` come from `api_errors`, which records **every** handled API error with status >= 400
  except 401, including ordinary 404 and validation responses.
- `storage.status` is one of `not_configured` (no default provider), `credentials_missing`
  (default provider has no credentials), `ok`, or `unavailable` (probe threw). Only `status`,
  `providerId`, and `checkedAt` are present outside the `ok` case.
- The quota probe runs synchronously on every call, so a slow provider slows this endpoint.
  The warning level uses `quota.warnPercent` (default 85) and a hard-coded critical threshold
  of 95 percent. `KINOVA_QUOTA_WARN_PERCENT` and `KINOVA_QUOTA_CRITICAL_PERCENT`, although
  declared in the environment type, are not read.
- `recentEvents` returns the 10 newest `system_events` rows. The only event type currently
  written is `backup.restored`.
- `lastBackup` is the newest `backup_jobs` row regardless of status.

## `GET /api/v1/monitoring/alerts`

Derives alerts from current state. There is no alert storage, no acknowledgement, and no
notification delivery; the list is recomputed per request.

```json
{
  "success": true,
  "data": {
    "generatedAt": "2026-12-03T12:00:00.000Z",
    "alerts": [
      { "code": "no_connected_provider", "level": "critical", "message": "No storage provider is connected; uploads and backups will fail." }
    ]
  }
}
```

| Code | Level | Trigger |
| --- | --- | --- |
| `provider_error` | critical | one alert per provider whose status is `error` |
| `no_connected_provider` | critical | zero providers with status `connected` |
| `api_error_spike` | warning | 20 or more `api_errors` rows in the last hour |
| `failed_login_spike` | warning | failed logins in the last 15 minutes reach `security.failedLoginLimit` |
| `backup_failed` | warning | the newest backup job has a non-null `error` |
| `storage_quota_warning` | warning | default provider usage reaches `quota.warnPercent` |
| `storage_quota_critical` | critical | default provider usage reaches 95 percent or is full |

A transient failure of the quota probe is swallowed and produces no alert.
`backup_failed` inspects the newest job only, so an older failure does not alert.

## `GET /api/v1/monitoring/events`

Administrator. Paginated list of `system_events`, newest first. `page` defaults to 1,
`pageSize` to 50 with a maximum of 200; `meta.total` is included.

```json
{
  "success": true,
  "data": {
    "items": [
      { "id": "e001...", "type": "backup.restored", "severity": "critical", "detail": { "jobId": "b001...", "applied": 3 }, "createdAt": "2026-12-03T11:00:00.000Z" }
    ]
  },
  "meta": { "page": 1, "pageSize": 50, "total": 1 }
}
```

**Limitation:** only `backup.restored` is ever recorded, so this feed is nearly empty in
practice.

## `GET /api/v1/monitoring/errors`

Administrator. Paginated list of `api_errors`, newest first, same defaults as above.

```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "x001...",
        "at": "2026-12-03T11:59:00.000Z",
        "method": "GET",
        "path": "/api/v1/members",
        "status": 403,
        "code": "forbidden",
        "detail": "Administrator access is required."
      }
    ]
  },
  "meta": { "page": 1, "pageSize": 50, "total": 240 }
}
```

`detail` is the error message for handled errors and `null` for `internal_error`, so internal
failures are recorded without leaking messages. 401 responses are not recorded. There is no
filtering, retention, or deletion endpoint, so the table grows until it is cleaned outside the
API.

## `GET /api/v1/monitoring/access-logs`

Administrator. Paginated list of `admin_access_logs`, newest first.

```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "l001...",
        "adminAccountId": "77aa...",
        "conversationId": "c9f1...",
        "messageId": "m002...",
        "action": "view_messages",
        "reason": "Reported harmful content, reviewing",
        "deviceId": "e1f0...",
        "keyVersionId": "aa01...",
        "at": "2026-12-03T11:00:00.000Z",
        "ip": "203.0.113.7"
      }
    ]
  },
  "meta": { "page": 1, "pageSize": 50, "total": 3 }
}
```

`action` is `view_messages` (one row per message returned by
`POST /conversations/:id/admin-access`) or `view_file` (from
`POST /attachments/:id/admin-access`). `messageId` is `null` for file access on files that are
not yet attached. `keyVersionId` is the first active administrator key version of the caller, and
`deviceId` is the administrator device supplied in the request body (not a header) for both
actions.

There is no filter by administrator, conversation, or date.

**Limitation:** each admin-access call writes one row per message, so a 50-message review
creates 50 rows. There is no field for the number of files returned, and no way to page through
a single access session.

## Audit log

Audit entries are append-only and hash-chained: each row stores `prev_hash` and a `hash`
computed over the entry fields plus `prev_hash`. The audit writer computes both inside a single
D1 statement sequence, so any external modification of a row breaks the chain and is detected
by verification. See [Security architecture](../security/architecture.md) for the integrity
model.

Audit entry:

```json
{
  "seq": 812,
  "id": "a001...",
  "at": "2026-12-03T12:00:00.000Z",
  "actorType": "user",
  "actorId": "9c31...",
  "action": "settings.change",
  "targetType": "setting",
  "targetId": "quota.warnPercent",
  "result": "success",
  "severity": "warning",
  "detail": { "from": 85, "to": 90 },
  "ip": "203.0.113.7",
  "prevHash": "<64 hex>",
  "hash": "<64 hex>"
}
```

`actorType` is `user`, `admin`, `system`, or `anonymous`. `result` is `success`, `failure`, or
`denied`. `severity` is `info`, `warning`, or `critical`. `seq` is a monotonic integer assigned
by the database. `detail` is an object; an unparsable payload yields `{}`.

### `GET /api/v1/audit`

Administrator. Paginated, newest first by `seq`. `page` defaults to 1, `pageSize` to 50 with a
maximum of 100; `meta.total` reflects the filtered count.

| Query | Rule |
| --- | --- |
| `actorId` | exact match on `actor_id` |
| `action` | exact match, for example `device.revoke` |
| `result` | `success`, `failure`, `denied`; anything else is `400 validation_error` |
| `severity` | `info`, `warning`, `critical`; anything else is `400 validation_error` |
| `targetType` | exact match, for example `attachment` |
| `from` | inclusive ISO timestamp lower bound on `at` |
| `to` | inclusive ISO timestamp upper bound on `at` |

No text search over `detail` is supported, and `actorId`, `action`, and `targetType` are not
validated against known values.

### `GET /api/v1/audit/verify`

Administrator. Recomputes hashes for the newest `limit` entries (default 2000, maximum 20000)
and walks the chain in ascending order.

```json
{
  "success": true,
  "data": {
    "checked": 812,
    "partial": false,
    "valid": true,
    "brokenAt": null,
    "firstSeq": 1,
    "lastSeq": 812
  }
}
```

- `partial` is `true` when exactly `limit` rows were read, meaning older entries were not
  checked.
- `brokenAt` is `{ "seq": 812, "id": "...", "reason": "hash_mismatch" }` or `null`. Reasons are
  `hash_mismatch` (recomputed hash differs), `broken_link` (`prev_hash` does not match the
  previous row's `hash`), and `unexpected_first_link` (the oldest checked row has a non-null
  `prev_hash` while the scan was not partial).
- With `partial: true`, `unexpected_first_link` cannot be reported, since the scan started in
  the middle of the chain.

Verification is read-only and writes no audit entry. Very large `limit` values are hashed in
the Worker and may hit the CPU limit.

### `GET /api/v1/audit/export`

Administrator. Streams CSV of the newest entries, newest first, honouring the same filters as
`GET /api/v1/audit`.

`limit` defaults to `audit.exportMaxRows` (default 10000) and is capped by that setting, which
itself is capped at 100000. The response is UTF-8 with a BOM and CRLF line endings,
`content-type: text/csv; charset=utf-8`, `cache-control: no-store`, and
`content-disposition: attachment; filename="kinova-audit-YYYY-MM-DD.csv"`.

Columns, in order: `seq`, `at`, `actor_type`, `actor_id`, `action`, `target_type`, `target_id`,
`result`, `severity`, `ip`, `detail_json`, `prev_hash`, `hash`. Every cell is quoted and
embedded quotes are doubled. `detail_json` is the raw stored JSON string.

Each export appends a `warning` `audit.export` entry recording the row count, so exports are
themselves audited.

**Limitation:** there is no retention or archival job. `retention.auditDays` is stored but
never applied, so the chain grows indefinitely and `verify` covers only the newest window.

### `GET /api/v1/audit/:id`

Administrator. Returns one entry by `id` (not by `seq`). Unknown id: `404 not_found`.

**Limitation:** there is no endpoint to read the chain position of a specific `seq`, and no
export of the hash of the newest entry alone, which a client would need to anchor an external
verification.

## Combined verification workflow

1. `GET /api/v1/audit?pageSize=100` to read the newest entries with their `hash` values.
2. `GET /api/v1/audit/verify?limit=20000` until `partial` is `false` to confirm the whole chain.
3. `GET /api/v1/audit/export?from=<timestamp>` to archive a window externally.

All three require an administrator session; there is no read-only auditor role.