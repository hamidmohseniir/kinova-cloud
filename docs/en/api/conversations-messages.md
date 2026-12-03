# API: Conversations and Messages

Base path: `/api/v1`. Envelope and error conventions are in [API conventions](./README.md).
How content keys and envelopes are produced is described in
[Backend architecture](../architecture/backend.md) and
[Security architecture](../security/architecture.md).

Every endpoint below requires an active family member. Membership is checked per conversation;
a non-member receives `404 not_found` (the API never reveals that a conversation exists).

## Conversation object

```json
{
  "id": "c9f1...",
  "title": "Family",
  "kind": "group",
  "encryptionMode": "managed",
  "status": "active",
  "createdByMemberId": "1b2a...",
  "createdAt": "2026-11-01T09:00:00.000Z",
  "updatedAt": "2026-12-03T12:00:00.000Z",
  "messageCount": 42,
  "lastMessageAt": "2026-12-03T11:59:00.000Z",
  "members": [
    { "id": "1b2a...", "name": "Family Owner" },
    { "id": "44de...", "name": "Sara" }
  ]
}
```

`members` lists current members only (`left_at IS NULL`).

## `GET /api/v1/conversations`

Lists conversations the caller belongs to, ordered by `COALESCE(last_message_at, updated_at)`
descending. Pagination: `page` (default 1), `pageSize` (1–100, default 50).

```json
{
  "success": true,
  "data": { "items": [ { "...": "conversation object" } ] },
  "meta": { "page": 1, "pageSize": 50, "total": 3 }
}
```

## `POST /api/v1/conversations`

Request:

```json
{
  "kind": "group",
  "title": "Family",
  "memberIds": ["44de...", "77bb..."],
  "encryptionMode": "managed"
}
```

Rules:

| Field | Rule |
| --- | --- |
| `kind` | `direct` or `group`; default `group` |
| `memberIds` | non-empty; duplicates removed; the caller is removed from the list; every id must be an active member |
| `title` | required for `group` (1–120 characters); ignored for `direct` |
| `encryptionMode` | optional; when supplied it must equal the current `encryption.mode`, otherwise `400 encryption_mode_mismatch` |

Additional behavior:

- `direct` requires exactly one other member (`400 validation_error` otherwise) and does not
  require administrator rights. A second direct conversation with the same pair returns
  `409 direct_exists` with `details.conversationId` pointing at the existing conversation.
- `group` requires **administrator** rights (`403 forbidden`).
- A `direct` conversation title is the counterpart's display name, falling back to
  `"Direct conversation"`.
- The creator gets conversation role `admin`; everyone else gets `member`.
- The conversation always adopts the current global encryption mode, not the requested value.
- Response `201` with the conversation object.
- Audit entry `conversation.create` (`info`).

Errors: `400 validation_error`, `400 encryption_mode_mismatch`, `403 forbidden`,
`409 direct_exists`.

**Limitation:** there is no endpoint to leave a conversation on your own behalf, and no
`DELETE /conversations/:id`. Archiving is the only exit.

## `GET /api/v1/conversations/:id`

Returns the conversation object. Non-members: `404 not_found`.

## `PATCH /api/v1/conversations/:id`

Administrator account required, plus membership of the conversation. Accepts `title`
(1–120 characters) and `status` (`active` or `archived`).

```json
{ "success": true, "data": { "...": "conversation object with members: []" } }
```

**Inconsistency:** this response returns `members: []`, unlike `GET` and `POST`, which return
the member list. Clients must not treat the empty array as "no members".

## `POST /api/v1/conversations/:id/members`

Administrator account required, plus membership of the conversation. Adds members by id;
entries must be active family members.

```json
{ "memberIds": ["9c31..."] }
```

Uses an upsert on the membership row, so previously removed members are re-added by clearing
`left_at`. Response: `{ "added": ["9c31..."] }`. Duplicates within the request are collapsed.

**Limitation:** there is no check against `devices` count or key availability here. If a
re-added member has no active device, they cannot read new content until they register one.

## `DELETE /api/v1/conversations/:id/members/:memberId`

Administrator account required, plus membership of the conversation. Sets `left_at` on the
membership row and appends a `warning` audit entry (`conversation.member_remove`).

- Not a current member: `404 not_found`.
- Removing the last member whose conversation role is `admin`: `409 last_admin`.

Response: `{ "removed": true }`.

**Inconsistency:** the conversation-level role (`admin`/`member` in `conversation_members`) is
never used for authorization. Every management endpoint above checks the administrator account
instead, and the role is not exposed in responses. It only feeds the `last_admin` guard, so a
member with conversation role `admin` has no extra rights.

## `GET /api/v1/conversations/:id/keys`

Returns the public keys senders need for this conversation: the current key of every active
device belonging to a current member.
```json
{
  "success": true,
  "data": {
    "items": [
      {
        "deviceId": "e1f0...",
        "memberId": "44de...",
        "memberName": "Sara",
        "deviceName": "Pixel 9",
        "keyId": "bb31...",
        "publicKey": "<base64>",
        "alg": "x25519",
        "version": 1
      }
    ]
  }
}
```

Each row resolves the device's current key via `devices.current_key_id`, so exactly one row per
device is returned. Devices of members who left are excluded, so a sender can never wrap content
for a removed member by accident. Administrator keys are not included here; fetch them from
`GET /api/v1/admin/keys/public` in managed mode.

## `GET /api/v1/conversations/:id/messages`

Query parameters:

| Name | Rule |
| --- | --- |
| `limit` | default 50, maximum 100 |
| `before` | ISO-8601 timestamp cursor; returns messages created strictly before it |
| `x-kinova-device` header | optional; when present the device must be an active device owned by the caller |

Messages are returned newest first.

```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "m001...",
        "conversationId": "c9f1...",
        "senderMemberId": "1b2a...",
        "senderName": "Family Owner",
        "senderDeviceId": "e1f0...",
        "kind": "text",
        "encryptionMode": "managed",
        "keyVersion": 1,
        "createdAt": "2026-12-03T11:59:00.000Z",
        "ciphertext": "<base64>",
        "envelope": { "recipientType": "device", "recipientId": "e1f0...", "wrappedKey": "<base64>", "alg": "x25519" }
      }
    ]
  },
  "meta": { "hasMore": true }
}
```

When the request is authenticated with an active device, the server attaches the envelope
addressed to that device as `envelope`; it does not decrypt anything. Otherwise both
`ciphertext` and `envelope` are `null`, which lets a client show placeholders without
returning unreadable payloads.

## `POST /api/v1/conversations/:id/messages`

Sends a message. Requires an authenticated **active device** via `x-kinova-device`; the device
must be active and owned by the caller.

Headers:

- `x-kinova-device: <deviceId>` (required)
- `Idempotency-Key: <opaque string>` (optional, see below)

Request:

```json
{
  "kind": "text",
  "ciphertext": "<base64>",
  "encryptionMode": "managed",
  "keyVersion": 1,
  "envelopes": [
    { "recipientType": "device", "recipientId": "e1f0...", "wrappedKey": "<base64>", "alg": "x25519" },
    { "recipientType": "device", "recipientId": "aa22...", "wrappedKey": "<base64>", "alg": "x25519" },
    { "recipientType": "admin_key", "recipientId": "aa01...", "wrappedKey": "<base64>", "alg": "x25519" }
  ]
}
```

Field rules:

| Field | Rule |
| --- | --- |
| `kind` | `text` (default), `image`, `file`, `voice`, `system`; `system` requires administrator rights |
| `ciphertext` | 16–1,048,576 characters, and at most `messaging.maxMessageBytes` (default 65536) |
| `encryptionMode` | required; must equal the global `encryption.mode` (`400 encryption_mode_mismatch`) |
| `keyVersion` | positive integer, default `1` |
| `envelopes` | exact coverage of the conversation keys |

The ciphertext limit is compared against the **string length**, not the decoded byte count, so a
base64 payload can encode slightly fewer bytes than the limit. Exceeding
`messaging.maxMessageBytes` returns `413 message_too_large`.

Envelope coverage rules:

- **Managed mode:** every active device of every current member must have exactly one envelope,
  and every active administrator key must have exactly one `admin_key` envelope. Missing
  administrator keys on the server produce `409 admin_key_missing`; a mismatch between the
  supplied and required recipient sets produces `400 envelope_coverage` or
  `400 admin_envelope_coverage`. Duplicate recipients return `400 validation_error`.
- **E2EE mode:** device envelopes only. Any `admin_key` envelope returns
  `400 e2ee_admin_envelope_forbidden`.

Response `201`:

```json
{
  "success": true,
  "data": {
    "id": "m002...",
    "conversationId": "c9f1...",
    "senderMemberId": "1b2a...",
    "senderDeviceId": "e1f0...",
    "kind": "text",
    "encryptionMode": "managed",
    "keyVersion": 1,
    "createdAt": "2026-12-03T12:00:00.000Z"
  }
}
```

The response deliberately omits `ciphertext` and envelopes.

Idempotency: when `Idempotency-Key` is supplied, a repeated request with the same key and the
same request hash returns the stored response instead of creating a second message. Reusing a
key with a different payload returns `409 idempotency_conflict`. Stored idempotency records
expire after 86400 seconds. Without the header, retries create duplicates.

Errors: `400 validation_error`, `400 encryption_mode_mismatch`, `400 device_required`,
`400 envelope_coverage`, `400 admin_envelope_coverage`, `400 e2ee_admin_envelope_forbidden`,
`403 forbidden`, `403 device_revoked`, `404 device_not_found`, `404 not_found`,
`409 conversation_archived`, `409 admin_key_missing`, `409 idempotency_conflict`,
`413 message_too_large`.

## `POST /api/v1/messages/:id/receipts`

Records a delivery or read receipt from a device. Requires `x-kinova-device` and an active
membership in the message's conversation (else `404 not_found`).

```json
{ "status": "read" }
```

`status` is `delivered` or `read`. Receipts are only accepted when `messaging.receipts` is
`true`; otherwise `409 receipts_disabled`. The row is keyed by (message, device, status) and the
timestamp is refreshed on repeat, so one device can hold both a `delivered` and a `read` row for
the same message. Response: `{ "recorded": true }`.

## `POST /api/v1/conversations/:id/admin-access`

Administrator content access for **managed** conversations only. Requires `x-kinova-reauth`.

```json
{
  "reason": "Reported harmful content, reviewing",
  "deviceId": "e1f0...",
  "messageId": "m002..."
}
```

| Field | Rule |
| --- | --- |
| `reason` | 10–500 characters |
| `deviceId` | 8–128 characters; must be one of the caller's own active devices |
| `messageId` | optional; must belong to the conversation |

Behavior:

- Caller must be a conversation member (`403 forbidden` otherwise) and at least one active
  administrator key must exist (`409 admin_key_missing`).
- With `messageId`, one message is returned; an E2EE message returns `403 admin_access_denied_e2ee`.
- Without `messageId`, the last 50 managed messages are returned; if there are none,
  `409 no_managed_content`. A conversation with no administrator envelopes returns
  `409 no_admin_envelope`.
- Every returned message without an `admin_key` envelope is skipped; if none remain,
  `409 no_admin_envelope`.
- One `admin_access_logs` row with action `view_messages` is written per returned message, and
  one `critical` audit entry `admin.content.view` is written for the call.

```json
{
  "success": true,
  "data": {
    "messages": [
      {
        "id": "m002...",
        "ciphertext": "<base64>",
        "encryptionMode": "managed",
        "keyVersion": 1,
        "createdAt": "2026-12-03T12:00:00.000Z",
        "envelopes": [
          { "recipientId": "aa01...", "wrappedKey": "<base64>", "alg": "x25519" }
        ]
      }
    ]
  }
}
```

The server never decrypts. It returns the ciphertext plus the administrator envelopes the
caller can unwrap client-side.

**Limitation:** E2EE conversations are never accessible to administrators, and there is no
endpoint that lists `admin_access_logs` for a conversation; use `GET /api/v1/monitoring/access-logs`
(see [Monitoring and audit](./monitoring-audit.md)).

## `GET /api/v1/conversations/:id/search`

Membership is checked first (non-members get `404 not_found`). The endpoint then always
returns `422 server_search_unsupported`.

**Limitation:** server-side search is not implemented for any mode, because the server cannot
read ciphertext. Clients must search locally after decrypting.

## Deleted and edited messages

**Limitation:** there is no `PATCH` or `DELETE` for messages. Messages are immutable once
created, and no conversation deletion endpoint exists.