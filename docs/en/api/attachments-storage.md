# API: Attachments and Storage

Base path: `/api/v1`. Envelope and error conventions are in [API conventions](./README.md).
The storage provider model, the attachment lifecycle, and the provider capabilities are
described in [Backend architecture](../architecture/backend.md).

Attachment content is uploaded **through the Worker**, not directly to the provider
(`capabilities.directUpload` is `false` for every provider). The server never encrypts or
decrypts file content: bytes are stored as given, and the per-file key is wrapped in
envelopes just like message content.

## Attachment object

```json
{
  "id": "f0aa...",
  "messageId": "m002...",
  "conversationId": "c9f1...",
  "uploadedByMemberId": "1b2a...",
  "name": "birthday.jpg",
  "mimeType": "image/jpeg",
  "sizeBytes": 204800,
  "kind": "image",
  "encryptionMode": "managed",
  "status": "stored",
  "checksum": { "value": "<64 hex>", "source": "server" },
  "createdAt": "2026-12-03T12:00:00.000Z",
  "storedAt": "2026-12-03T12:01:00.000Z",
  "envelope": { "wrappedKey": "<base64>", "alg": "x25519" }
}
```

- `kind` is one of `image`, `video`, `audio`, `document`, `archive`, `other`, derived from the
  MIME type.
- `status` is one of `pending`, `stored`, `archived`, `orphan`, `deleted`.
- `checksum.source` is `server`, `client`, or `none`; `checksum.value` is `null` when unknown.
- `messageId` is `null` until the file is attached to a message.
- `envelope` is present only on `GET /attachments/:id` when a valid active device header is
  supplied.

## Lifecycle

1. `POST /attachments/upload-authorize` creates a `pending` row and returns the upload target.
2. `POST /attachments/:id/content` uploads bytes; status becomes `stored`.
3. `POST /attachments/:id/keys` registers per-file envelopes (device and, in managed mode,
   admin recipients).
4. `POST /attachments/:id/attach` binds the file to one of the caller's messages.
5. `POST /attachments/:id/archive` / `restore` move between `archived` and `stored`.
6. `DELETE /attachments/:id` marks the row `deleted` and removes the provider object.

Pending rows older than `cleanup.orphanAgeHours` (default 24) become `orphan` through
`POST /attachments/cleanup`.

## `POST /api/v1/attachments/upload-authorize`

Requires an active member and an active device (`x-kinova-device`).

Request:

```json
{
  "conversationId": "c9f1...",
  "name": "birthday.jpg",
  "mimeType": "image/jpeg",
  "sizeBytes": 204800,
  "encryptionMode": "managed",
  "checksumSha256": "<optional 64 hex characters>"
}
```

Validation:

| Field | Rule |
| --- | --- |
| `conversationId` | required, and the caller must be a member (`403 forbidden` otherwise) |
| `name` | 1–255 characters after trimming, no `/`, `\`, or control characters; else `400 invalid_file_name` |
| `mimeType` | required, lower-cased and stripped of parameters; must start with one of `image/`, `video/`, `audio/`, `text/`, `application/pdf`, `application/zip`, `application/x-zip-compressed`, `application/json`, `application/octet-stream`, `application/msword`, `application/vnd.openxmlformats-officedocument`, `application/vnd.oasis.opendocument`; else `415 mime_not_allowed` |
| `sizeBytes` | positive integer; above the limit returns `413 file_too_large` |
| `encryptionMode` | optional; when supplied it must equal the current mode (`400 encryption_mode_mismatch`) |
| `checksumSha256` | optional 64 hex characters (`400 validation_error` otherwise) |

The size limit is
`min(KINOVA_MAX_UPLOAD_BYTES (default 250 MiB), files.maxUploadMb (default 250) MiB)`.

A default provider must be **connected**, otherwise `503 storage_not_configured`.

Response `201`:

```json
{
  "success": true,
  "data": {
    "attachmentId": "f0aa...",
    "encryptionMode": "managed",
    "provider": { "id": "sp-google-drive", "name": "Google Drive", "kind": "googleDrive" },
    "upload": {
      "method": "worker",
      "path": "/api/v1/attachments/f0aa.../content",
      "headers": ["authorization", "x-kinova-device", "content-length"],
      "maxBytes": 262144000
    },
    "chunkSizeMb": 8,
    "expiresAt": "2026-12-04T12:00:00.000Z"
  }
}
```

`expiresAt` is advisory: it is `createdAt + cleanup.orphanAgeHours`, the point at which the
pending row becomes eligible for orphan cleanup. Nothing rejects an upload after that time.

The row records the current encryption mode, not the requested value. Appends an
`attachment.authorize` audit entry.

## `POST /api/v1/attachments/:id/content`

Uploads the bytes. Requires an active member and an active device, and only the **uploader**
may call it (`403 forbidden` otherwise).

Headers:

| Header | Rule |
| --- | --- |
| `content-length` | required (`411 length_required`), must equal the authorized `sizeBytes` (`400 size_mismatch`) |
| `x-kinova-checksum` | optional 64 hex characters (`400 invalid_checksum`) |

Behavior:

- A body is required (`400 missing_body`).
- Status must be `pending`; otherwise `409 already_uploaded`.
- Bodies up to 8 MiB are buffered; the server computes SHA-256 and, when
  `x-kinova-checksum` is present, compares it (`400 checksum_mismatch` on difference).
- Larger bodies are streamed; the client checksum is trusted and recorded with
  `checksumSource: "client"`.
- The provider must be present and configured (`503 storage_not_configured`).
- If the provider reports a different stored size, the object is deleted and the call fails
  with `502 provider_size_mismatch`.

Response `200`:

```json
{
  "success": true,
  "data": {
    "attachmentId": "f0aa...",
    "status": "stored",
    "sizeBytes": 204800,
    "checksum": "<64 hex or null>",
    "checksumSource": "server"
  }
}
```

Provider failures are mapped to: `507 quota-exceeded`, `429 rate-limited`, `404`, `400`,
`503 not-configured`, `401 unauthorized` or `reconnect-required`, otherwise `502`.

## `GET /api/v1/attachments`

Lists attachment metadata, newest first. Pagination: `page`, `pageSize` (1–100, default 50),
with `meta.total`.

| Query | Effect |
| --- | --- |
| `conversationId` | requires membership (`403 forbidden`); filters to that conversation |
| `status` | one of `pending`, `stored`, `archived`, `orphan`, `deleted`; unknown values return `400 validation_error` |

Without `conversationId`, non-admins see only their own uploads and administrators see all
non-deleted attachments. Rows with status `deleted` are always excluded.

## `GET /api/v1/attachments/:id`

Returns the attachment object. Callers may read it if they uploaded it or are a member of its
conversation (`403 forbidden` otherwise). Deleted or unknown ids return `404 not_found`.

Passing a `x-kinova-device` header adds `envelope` when that device is active, owned by the
caller, and has a device envelope for the file. A revoked or foreign device id returns
`403 device_revoked`. Omitting the header simply omits `envelope`.

## `GET /api/v1/attachments/:id/content`

Streams the stored bytes. Same visibility rule as above. Status must be `stored` or
`archived`, otherwise `409 not_stored`.

Response headers: `content-type`, `content-disposition` (`attachment` with ASCII fallback plus
RFC 5987 `filename*`), `cache-control: private, no-store`, `x-content-type-options: nosniff`,
`content-security-policy: default-src 'none'; sandbox`, and `content-length`.

**Limitation:** the bytes are the ciphertext the client uploaded. The API does not decrypt,
transcode, or produce thumbnails, and ranges are not supported.

## `POST /api/v1/attachments/:id/keys`

Registers (or replaces) the per-file key envelopes. Requires an active member and device, and
only the uploader may call it.

```json
{
  "envelopes": [
    { "recipientType": "device", "recipientId": "e1f0...", "wrappedKey": "<base64>", "alg": "x25519" },
    { "recipientType": "admin_key", "recipientId": "aa01...", "wrappedKey": "<base64>", "alg": "x25519" }
  ]
}
```

Coverage validation is the same as for messages in the same encryption mode (see
[Conversations and messages](./conversations-messages.md)). Existing envelopes are deleted and
replaced. Response: `{ "registered": 2 }`.

Errors: `400 validation_error`, `403 forbidden`, `404 not_found`, `409 deleted`,
`409 not_in_conversation`, `409 admin_key_missing`, `400 envelope_coverage`,
`400 admin_envelope_coverage`, `400 e2ee_admin_envelope_forbidden`.

## `POST /api/v1/attachments/:id/attach`

Binds a stored file to a message. Uploader only.

```json
{ "messageId": "m002..." }
```

Rules:

- Status must be `stored` (`409 not_stored`).
- `messageId` is 8–128 characters; the message must exist and belong to the caller
  (`403 forbidden` if it is someone else's message).
- The message must be in the same conversation (`400 conversation_mismatch`) and the same
  encryption mode (`409 encryption_mode_mismatch`).
- At least one envelope must exist (`409 keys_required`).
- A different, already bound message returns `409 already_attached`.

Response: `{ "attached": true, "messageId": "m002..." }`. Re-attaching to the same message is
allowed and idempotent.

**Limitation:** attaching does not modify or create the message; clients must send the message
first and then attach, and there is no endpoint listing the attachments of a message. Filter
by `conversationId` and match `messageId` client-side.

## `POST /api/v1/attachments/:id/archive` and `POST /api/v1/attachments/:id/restore`

Uploader or administrator. `archive` requires `stored`, `restore` requires `archived`;
anything else is `409 invalid_transition`. Both take no body and return
`{ "status": "archived" }` or `{ "status": "stored" }`.

Archived files remain downloadable; archiving is metadata only.

## `DELETE /api/v1/attachments/:id`

Uploader or administrator. Deletes the provider object, then marks the row `deleted` with
`deleted_at`. A provider `not-found` error is tolerated; any other provider error aborts the
call before the row is marked, so a failed delete does not lose track of the object. Appends a
`warning` audit entry. Returns `{ "deleted": true }`.

## `GET /api/v1/attachments/orphans`

Administrator. Returns up to 200 attachments that are `orphan`, or still `pending` and older
than `cleanup.orphanAgeHours` (default 24), oldest first.

## `POST /api/v1/attachments/cleanup`

Administrator. Optional JSON body `{ "delete": true }` (only read when the request content
type is JSON).

- Marks up to 200 eligible `pending` rows as `orphan`.
- With `delete: true`, deletes the provider object for each candidate and marks the row
  `deleted`; a row whose object deletion fails is skipped and stays untouched.
- Appends a `warning` `attachment.cleanup` audit entry.

```json
{ "success": true, "data": { "markedAsOrphan": 3, "deleted": 2 } }
```

**Limitation:** there is no scheduled cleanup. Rows accumulate until an administrator calls
this endpoint.

## `POST /api/v1/attachments/:id/admin-access`

Administrator content access for managed files. Requires `x-kinova-reauth`.

```json
{
  "reason": "Investigating a reported file",
  "deviceId": "e1f0..."
}
```

Behavior and errors:

- Deleted or unknown id: `404 not_found`.
- E2EE attachment: `403 admin_access_denied_e2ee`.
- Status not `stored` or `archived`: `409 not_stored`.
- Caller must be a member of the file's conversation: `403 forbidden`.
- `reason` is 10–500 characters; `deviceId` is 8–128 characters and must be the caller's own
  active device (`403 forbidden`).
- No active administrator key: `409 admin_key_missing`; no matching admin envelope:
  `409 no_admin_envelope`.

On success the raw stored bytes are returned with the same headers as the normal download,
plus `x-kinova-admin-envelopes`, a base64-encoded JSON array of
`{ recipientId, wrappedKey, alg }` for the caller's active administrator keys. One
`admin_access_logs` row with action `view_file` is written, plus a `critical`
`admin.file.view` audit entry.

**Limitation:** there is no endpoint to list the envelopes of an attachment, so a client can
only obtain its own envelope from `GET /attachments/:id` with a device header or from the
admin-access header above.

## Storage providers

Provider status is one of `connected`, `disconnected`, `error`, `unsupported`. The catalog is
seeded automatically with four entries:

| Id | Kind | Name | Default status |
| --- | --- | --- | --- |
| `sp-google-drive` | `googleDrive` | Google Drive | `connected` when `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REFRESH_TOKEN` are set; marked default |
| `sp-cloudflare-r2` | `r2` | Cloudflare R2 | `connected` when the `KINOVA_MEDIA` binding exists |
| `sp-sftp` | `sftp` | SFTP server | `unsupported` |
| `sp-s3` | `s3` | S3-compatible storage | `unsupported` |

Provider object:

```json
{
  "id": "sp-google-drive",
  "kind": "googleDrive",
  "name": "Google Drive",
  "status": "connected",
  "isDefault": true,
  "path": "",
  "error": null,
  "lastCheckAt": "2026-12-03T12:00:00.000Z",
  "capabilities": { "test": true, "quota": true, "directUpload": false, "supported": true }
}
```

`capabilities.quota` is `true` only for Google Drive; R2 reports no quota. SFTP and S3 report
`test: false` and `supported: false`. `path` is the prefix used inside the provider
(`kinova/` for R2, empty for Google Drive).

### `GET /api/v1/storage/overview`

Administrator. Returns `{ defaultProvider, providers }` where `defaultProvider` is the provider
object or `null` when none is marked default.

### `GET /api/v1/storage/providers`

Administrator. Returns `{ items: [provider objects] }`, default first, then by name.

### `POST /api/v1/storage/providers/:id/test`

Administrator. Probes the provider and updates its status.

- Unknown id: `404 provider_not_found`.
- `unsupported` kinds: `409 unsupported`.
- Missing credentials: the row is set to `disconnected` and the call fails with
  `503 provider_not_configured`.

Success sets `connected`, records `last_check_at`, appends a `storage.test` audit entry, and
returns:

```json
{
  "success": true,
  "data": {
    "status": "connected",
    "account": "owner@example.com",
    "quota": { "limitBytes": 16000000000, "usageBytes": 200000000, "remainingBytes": 15800000000, "usedPercent": 1.3 }
  }
}
```

Failure sets status `error` with the provider error code, appends a `warning` audit entry, and
returns the mapped error (`503`, `401`, `404`, `429`, or `502`).

### `POST /api/v1/storage/providers/:id/connect`

Exactly the same handler as `test` (an alias), including its errors and response.

**Limitation:** there is no OAuth flow endpoint. Google Drive credentials are supplied as
Worker secrets at deploy time; see
[Cloudflare deployment](../deployment/cloudflare.md#5-configure-worker-secrets).

### `POST /api/v1/storage/providers/:id/disconnect`

Administrator, **plus** `x-kinova-reauth`. Sets the provider to `disconnected`, clears the
default flag, and appends a `warning` audit entry.

If the provider was the default, a connected fallback is promoted: Google Drive first, then R2.
Returns `{ "disconnected": true }`. No body.

### `POST /api/v1/storage/providers/:id/default`

Administrator. Only a `connected` provider can become the default, otherwise
`409 provider_not_connected`. Clears the previous default in the same batch and appends a
`warning` audit entry. Returns `{ "defaultProviderId": "sp-cloudflare-r2" }`.

## `POST /api/v1/attachments/:id/migrate`

Administrator, **plus** `x-kinova-reauth`. Copies one stored file to another provider through
the Worker.

```json
{ "targetProviderId": "sp-cloudflare-r2" }
```

Rules and errors:

| Condition | Response |
| --- | --- |
| Unknown or deleted attachment | `404 not_found` |
| No stored content | `409 not_stored` |
| `targetProviderId` shorter than 4 characters or equal to the current provider | `400 validation_error` |
| Unknown provider | `404 provider_not_found` |
| Target is `sftp` or `s3` | `409 unsupported` |
| Target not connected | `409 provider_not_connected` |
| Source or target credentials missing | `503 storage_not_configured` |
| File larger than 20 MiB | `413 file_too_large_to_migrate` |
| Download fails | mapped provider error |
| Source checksum (when `checksum.source` is `server`) differs | `502 checksum_mismatch` |
| Upload fails | mapped provider error |

Each attempt writes a `storage_migrations` row (`running` then `success` or `failed` with an
error code). On success the attachment's `provider_id`, `storage_key`, and checksum are
updated, a `storage_objects` row is added, and the source object is deleted best effort.

```json
{
  "success": true,
  "data": {
    "migrated": true,
    "providerId": "sp-cloudflare-r2",
    "storageKey": "<provider object id>",
    "checksum": "<64 hex>",
    "sizeBytes": 204800
  }
}
```

Appends a `warning` `attachment.migrate` audit entry. Migrations are synchronous and are not
batched: one call moves one file.

**Limitation:** files above 20 MiB cannot be migrated by the Worker and must be copied
provider-side. There is no endpoint to list migration history.