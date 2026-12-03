# Kinova API Conventions

The Kinova REST API is served by the `core-api` Cloudflare Worker. This page defines the
conventions that apply to every endpoint, then links to the per-domain references.

- [Backend architecture](../architecture/backend.md)
- [Security architecture](../security/architecture.md)
- [Cloudflare deployment](../deployment/cloudflare.md)

## Base URL and versioning

- All application endpoints live under `/api/v1`.
- Operational endpoints live outside the prefix: `/health`, `/ready`, `/version`.
- `GET /api/v1/setup/status` is the only endpoint under the prefix that does not require a
  session; `POST /api/v1/setup/bootstrap` is the only unauthenticated write (it is guarded by
  the one-time bootstrap token).
- Legacy `/files`, `/files/:id`, and `/storage/status` routes exist but use a different,
  static-token authentication model and a different error shape. They are not part of this
  contract.
- `apiVersion` is reported as `1` by `GET /version`. The `v1` path segment is the contract
  version; there is no header or query-parameter version negotiation.

## Response envelope

Success:

```json
{
  "success": true,
  "data": { },
  "meta": { "page": 1, "pageSize": 50, "total": 132 }
}
```

- `data` is always present on success. It may be `null` for a few update endpoints that
  re-read a row and find nothing.
- `meta` is optional and omitted entirely when an endpoint has nothing to add.

Failure:

```json
{
  "success": false,
  "error": {
    "code": "validation_error",
    "message": "Field \"name\" is required and must be a string.",
    "details": { "field": "name" }
  }
}
```

- `code` is a stable machine-readable string; `message` is human-readable English.
- `details` is optional and usually `{ "field": "..." }` for validation errors, or
  `{ "retryAfterSeconds": n }` for rate limits.
- `401` responses also carry `WWW-Authenticate: Bearer`.

Two endpoints deliberately bypass the envelope and return raw bytes:
`GET /api/v1/attachments/:id/content` and `POST /api/v1/attachments/:id/admin-access`.

## HTTP status usage

| Status | Meaning in this API |
| --- | --- |
| `200` | Success. |
| `201` | Resource created (setup, member, invitation, device, message, attachment upload, admin key, recovery record, backup run). |
| `204` | CORS preflight success. API JSON endpoints do not return `204`. |
| `400` | Validation failure, malformed path, bad idempotency key, disallowed envelope set. |
| `401` | Missing/invalid/expired/revoked session, wrong credentials, provider unauthorized. |
| `403` | Authenticated but not permitted, missing step-up auth, CORS preflight refusal. |
| `404` | Unknown route or unknown/unauthorized resource (used intentionally to avoid leaking existence). |
| `405` | Path exists but method is not allowed; includes an `Allow` header. |
| `409` | State conflict: duplicate, already done, last-owner/last-admin protection, missing envelope prerequisites. |
| `410` | Invitation cancelled, expired, or exhausted. |
| `411` | Attachment upload without `Content-Length`. |
| `413` | JSON body too large, ciphertext too large, attachment too large, content too large to migrate/restore. |
| `415` | Request body is not `application/json`, or an attachment MIME type is not allowed. |
| `422` | Semantically unsupported: server-side search, non-settings restore scope, checksum mismatch on backup. |
| `429` | Rate limited. Includes `details.retryAfterSeconds`. |
| `500` | Unexpected server error. |
| `502` | Provider or backup operation failed upstream. |
| `503` | Missing binding or credentials (database, storage provider, backup key). |
| `507` | Storage quota exhausted (mapped from the provider error). |

## Error codes

Common codes, grouped by area. The per-domain pages list the rest inline.

| Area | Codes |
| --- | --- |
| Routing and transport | `not_found`, `method_not_allowed`, `invalid_path`, `internal_error`, `database_unavailable`, `invalid_json`, `payload_too_large`, `unsupported_media_type`, `validation_error` |
| Authentication | `unauthorized`, `invalid_credentials`, `account_disabled`, `session_expired`, `session_revoked`, `invalid_refresh_token`, `refresh_expired`, `rate_limited` |
| Step-up auth | `reauth_required`, `reauth_invalid`, `reauth_used`, `reauth_expired` |
| Setup | `setup_completed`, `setup_unavailable`, `bootstrap_expired`, `bootstrap_invalid` |
| Devices | `device_required`, `device_not_found`, `device_revoked`, `device_limit`, `device_already_revoked` |
| Idempotency | `invalid_idempotency_key`, `idempotency_conflict` |
| Storage providers | `provider_not_found`, `provider_not_configured`, `provider_not_connected`, `provider_error`, `unsupported`, `storage_not_configured`, `quota-exceeded`, `rate-limited` (provider), `reconnect-required` |
| Backups | `backup_key_missing`, `backup_failed`, `backup_too_large`, `backup_destination_missing`, `backup_download_failed`, `backup_checksum_mismatch`, `backup_corrupt`, `backup_invalid_format`, `backup_version_incompatible`, `no_version`, `restore_scope_unsupported`, `confirmation_required`, `backup_decrypt_failed` |

## Authentication headers

| Header | Used by | Notes |
| --- | --- | --- |
| `Authorization: Bearer <access token>` | Every authenticated endpoint | Tokens start with `kva_`. Hashes only are stored server-side. |
| `x-kinova-device: <device id>` | Message send, receipts, attachment authorize/upload/keys; optional on message list and attachment get | Must reference an `active` device owned by the caller's member. Missing on a required endpoint gives `400 device_required`. |
| `x-kinova-reauth: <reauth token>` | Reauth-protected operations | Tokens start with `kar_`, are single use, and are bound to one session. Obtain with `POST /api/v1/auth/reauth`. |
| `Idempotency-Key: <key>` | `POST /api/v1/conversations/:id/messages` | 8–128 characters from `A-Z a-z 0-9 . _ : -`. See below. |
| `Content-Length` | `POST /api/v1/attachments/:id/content` | Required; must equal the authorized `sizeBytes`. |
| `x-kinova-checksum` | `POST /api/v1/attachments/:id/content` | Optional lowercase/uppercase hex SHA-256. Compared against server-computed bytes up to 8 MiB. |

`Idempotency-Key` semantics:

- Stored per user with a fingerprint of `method + path + JSON body`.
- A replay with the same key and same fingerprint returns the stored response body and status
  (for message sends, `201`) for 24 hours.
- The same key with a different fingerprint returns `409 idempotency_conflict`.
- Malformed keys return `400 invalid_idempotency_key`.
- Only message send implements idempotency today.

## Pagination

Two styles exist:

1. **Page/pageSize.** Query parameters `page` (1-based, default 1) and `pageSize`.

   | Endpoint | Default | Maximum |
   | --- | --- | --- |
   | `GET /api/v1/members` | 50 | 200 |
   | `GET /api/v1/auth/login-history` | 20 | 100 |
   | `GET /api/v1/conversations` | 50 | 100 |
   | `GET /api/v1/attachments` | 50 | 100 |
   | `GET /api/v1/monitoring/events` | 50 | 200 |
   | `GET /api/v1/monitoring/errors` | 50 | 200 |
   | `GET /api/v1/monitoring/access-logs` | 50 | 200 |
   | `GET /api/v1/audit` | 50 | 100 |

   The response carries `meta: { page, pageSize, total }`. Invalid values fall back to the
   default; oversized values are clamped, not rejected.

2. **Cursor.** `GET /api/v1/conversations/:id/messages` uses `limit` (default 50, maximum
   100) and `before` (an ISO timestamp cursor), and returns `meta: { hasMore: boolean }`.

Endpoints with fixed caps and no pagination metadata: devices (200 rows), invitations (100),
orphan attachments (200). Sessions, admin keys, conversation recipient keys, and audit
verification return complete result sets subject to their own internal limits.

## Data conventions

- Timestamps are ISO 8601 UTC strings (`2026-12-03T12:00:00.000Z`).
- Identifiers are UUIDv4 strings unless stated otherwise (storage provider ids are stable
  slugs such as `sp-google-drive`; provider object keys are opaque).
- Field names in responses are camelCase; request bodies are camelCase too.
- Encryption material is base64 or base64url text; the server does not decode or validate
  key contents beyond length and character patterns.
- Unknown JSON fields in request bodies are ignored unless the endpoint validates the whole
  object.

## Endpoint index

| Document | Coverage |
| --- | --- |
| [Setup and authentication](./setup-auth.md) | Setup status and bootstrap; login, refresh, logout, logout-all, me, sessions, session revoke, login history, reauth. |
| [Members, invitations, devices, admin keys](./members-devices.md) | Member CRUD, invitations validate/redeem/revoke, device list/register/revoke, administrator keys and recovery records. |
| [Conversations and messages](./conversations-messages.md) | Conversation CRUD, members, recipient keys, message send/list, receipts, admin access, search limitation. |
| [Attachments and storage](./attachments-storage.md) | Upload authorization, content upload, metadata, download, key envelopes, attach, archive/restore, migrate, delete, orphans, storage providers. |
| [Settings and backups](./settings-backups.md) | Settings list/update/bulk/history, encryption mode change, backup run/verify/list/get/policy/preview/restore. |
| [Monitoring and audit](./monitoring-audit.md) | Monitoring summary, alerts, events, errors, admin access logs; audit list/get/verify/export. |

## Consistency notes

- Every route in `services/core-api/src/api/index.ts` is documented in the pages above.
- `GET /api/v1/conversations/:id/search` exists but always returns `422`; it documents the
  absence of server-side search rather than a feature.
- There is no OpenAPI document maintained alongside this guide; these pages are the reference.