# API: Members, Invitations, Devices, Admin Keys

Base path: `/api/v1`. Envelope and error conventions are in [API conventions](./README.md).

Roles referenced here are family roles (`owner`, `admin`, `member`, `restricted`) and
conversation roles (`admin`, `member`). A user is an **administrator** only when an active
`admin_accounts` row exists; a family role of `admin` alone does not grant admin endpoints.

## Members

### `GET /api/v1/members`

Active member required. Administrators see all members including `suspended` ones and receive
the `note` field; other members do not receive `note`.

Query parameters:

| Name | Values | Default |
| --- | --- | --- |
| `page` | integer >= 1 | 1 |
| `pageSize` | 1–200 | 50 |
| `status` | `active`, `invited`, `suspended` | all |
| `q` | free text, matched against display name and email with escaped `LIKE` | none |
| `sort` | `name`, `joinedAt`, `lastActive`, `role` | `joinedAt` |
| `order` | `asc`, `desc` | `desc` |

```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "1b2a...",
        "userId": "8f1c...",
        "name": "Family Owner",
        "email": "owner@example.com",
        "role": "owner",
        "status": "active",
        "joinedAt": "2026-11-01T09:00:00.000Z",
        "lastActiveAt": "2026-12-03T11:58:00.000Z",
        "deviceCount": 2
      }
    ]
  },
  "meta": { "page": 1, "pageSize": 50, "total": 1, "viewer": "owner" }
}
```

`deviceCount` counts only `active` devices. Unknown `status` values return
`400 validation_error`.

### `GET /api/v1/members/:id`

Active member required. Non-admins cannot read suspended members (`404 not_found`). Returns a
single member object with the same fields as above, plus `note` for administrators.

### `POST /api/v1/members`

Administrator required. Creates an invited user plus a targeted invitation in one batch.

Request:

```json
{
  "name": "Sara",
  "email": "sara@example.com",
  "role": "member"
}
```

`role` accepts `member`, `admin`, or `restricted` and defaults to `member`; `owner` is
rejected. The invitation lifetime comes from `membership.inviteTtlHours` (default 24).

Response `201`:

```json
{
  "success": true,
  "data": {
    "member": {
      "id": "44de...",
      "userId": "9c31...",
      "name": "Sara",
      "email": "sara@example.com",
      "role": "member",
      "status": "invited",
      "joinedAt": "2026-12-03T12:00:00.000Z",
      "lastActiveAt": null,
      "deviceCount": 0
    },
    "invitation": {
      "id": "6a02...",
      "token": "kin_...",
      "code": "ABCD-2345",
      "expiresAt": "2026-12-04T12:00:00.000Z",
      "maxUses": 1,
      "uses": 0,
      "note": "member-onboarding"
    }
  }
}
```

The user row is created with a placeholder password (`'!'`) that can never authenticate until
the invitation is redeemed. Errors: `409 email_taken`, `400 validation_error`,
`403 forbidden`.

**Limitation:** the invitation token and code are returned only in this response. There is no
endpoint to re-read a token, and no mail transport to deliver it.

### `PATCH /api/v1/members/:id`

Administrator required. Accepts any subset of:

| Field | Rules |
| --- | --- |
| `name` | 2–120 characters; updates `users.display_name` |
| `note` | string or `null`; trimmed, empty becomes `null` |
| `role` | `owner`, `admin`, `member`, `restricted` |
| `status` | `active`, `invited`, `suspended` |

Protections:

- Demoting the last active `owner` returns `409 last_owner`.
- Promoting an `invited` member to `active` returns `409 invite_pending`; activation happens
  through invitation redemption.
- Suspending an `owner` returns `409 owner_required`.
- Suspending any member also revokes that member's active devices and all live sessions in the
  same batch, and the audit entry severity becomes `warning`.
- Empty update sets return `400 validation_error`.

Returns the refreshed member object (with `note`).

**Limitation:** there is no member deletion endpoint. Members are suspended, never removed,
and their conversations keep historical membership rows with `left_at` set.

## Invitations

Invitation statuses are derived, not stored: `cancelled` when `revoked_at` is set, `expired`
past `expires_at`, `exhausted` when `uses >= max_uses`, otherwise `active`.

### `POST /api/v1/invitations`

Administrator required. Creates an open invitation not tied to a user.

Request (all optional):

```json
{
  "expiresInHours": 24,
  "maxUses": 1,
  "note": "For the grandparents"
}
```

- `expiresInHours`: integer 1–720, default `membership.inviteTtlHours`.
- `maxUses`: integer 1–50, default `membership.maxUses`.
- `note`: trimmed to 200 characters.

Response `201`:

```json
{
  "success": true,
  "data": {
    "invitation": {
      "id": "0d77...",
      "token": "kin_...",
      "code": "WXYZ-6789",
      "expiresAt": "2026-12-04T12:00:00.000Z",
      "maxUses": 1,
      "uses": 0,
      "status": "active",
      "note": "For the grandparents",
      "createdAt": "2026-12-03T12:00:00.000Z"
    }
  }
}
```

### `GET /api/v1/invitations`

Administrator required. Returns the 100 most recent invitations, newest first, with
`createdBy` (creator display name) and `targetEmail` (for onboarding invitations). No
pagination metadata; tokens are not re-exposed.

### `GET /api/v1/invitations/validate/:token`

Unauthenticated. `:token` may be the `kin_...` token **or** the `XXXX-XXXX` code (codes are
upper-cased before lookup). Limited to 60 checks per 15 minutes per IP.

```json
{
  "success": true,
  "data": {
    "valid": true,
    "reason": null,
    "expiresAt": "2026-12-04T12:00:00.000Z",
    "remainingUses": 1,
    "requiresProfile": false
  }
}
```

`reason` is `null` when valid, otherwise `not_found`, `cancelled`, `expired`, or `exhausted`.
An unknown token returns `200` with `{ valid: false, reason: "not_found" }` and no other
fields. `requiresProfile` is `true` for open invitations (no `target_user_id`), meaning the
redeemer must supply `name` and `email`.

### `POST /api/v1/invitations/redeem/:token`

Unauthenticated. Limited to 10 attempts per 15 minutes per IP.

Request (open invitation):

```json
{
  "email": "sara@example.com",
  "name": "Sara",
  "password": "<12-256 chars>",
  "device": {
    "name": "Pixel 9",
    "os": "Android",
    "model": "Pixel 9",
    "publicKey": "<base64>",
    "alg": "x25519"
  }
}
```

For a targeted onboarding invitation, `email` and `name` are ignored (the target user is
used); only `password` and `device` are required.

Response `201`:

```json
{
  "success": true,
  "data": {
    "user": { "id": "9c31...", "email": "sara@example.com", "displayName": "Sara" },
    "member": { "id": "44de...", "role": "member", "status": "active" },
    "device": { "id": "e1f0...", "name": "Pixel 9", "os": "Android", "model": "Pixel 9", "status": "active" },
    "session": {
      "id": "b5aa...",
      "accessToken": "kva_...",
      "refreshToken": "kvr_...",
      "accessExpiresAt": "2026-12-03T12:30:00.000Z",
      "refreshExpiresAt": "2027-01-02T12:00:00.000Z"
    }
  }
}
```

Behavior:

- The invitation use counter is consumed atomically with a conditional `UPDATE ... RETURNING`;
  if the invitation became unusable concurrently, the call fails with `410 invite_exhausted`.
- A new user is created as an active `member` with the supplied password; a targeted
  onboarding invitation updates the existing user's password and activates the invited member
  row.
- A device row and device key version 1 are created, and the session is bound to that device
  (`deviceLabel` becomes `"<name> (<os>)"`).
- If the batch fails, the use counter is decremented again.
- Device count is checked against `devices.maxPerMember` (default 5) with `409 device_limit`.

Errors: `404 invite_not_found`, `410 invite_cancelled`, `410 invite_expired`,
`410 invite_exhausted`, `409 account_exists` (a targeted invitation for an existing account
that is not an onboarding invitation), `409 email_taken`, `409 device_limit`,
`400 validation_error`.

### `POST /api/v1/invitations/:id/revoke`

Administrator required. Sets `revoked_at` when it is still null and appends a `warning` audit
entry. Idempotent: revoking an already revoked invitation still returns
`{ "revoked": true }`. Returns `404 not_found` for an unknown id.

## Devices

Device object shape used by the endpoints below:

```json
{
  "id": "e1f0...",
  "memberId": "44de...",
  "memberName": "Sara",
  "name": "Pixel 9",
  "os": "Android",
  "model": "Pixel 9",
  "keyAlg": "x25519",
  "registeredAt": "2026-12-03T12:00:00.000Z",
  "lastActiveAt": "2026-12-03T12:05:00.000Z",
  "status": "active",
  "revokedAt": null,
  "activeSessions": 1
}
```

### `GET /api/v1/devices`

Active member required. Non-admins see only their own devices; admins see all. Query
parameters: `status` (`active` or `revoked`) and `memberId` (non-admins may only pass their
own id, otherwise `403 forbidden`). Returns at most 200 rows, newest registration first, with
no pagination metadata.

### `GET /api/v1/members/:id/devices`

Active member required. Non-admins may only request their own member id (`403 forbidden`
otherwise). Returns `{ "items": [ ... ] }` for that member. Unknown member: `404 not_found`.

### `GET /api/v1/devices/:id`

Active member required. Non-admins may only read their own devices; another member's device
returns `404 not_found`.

### `POST /api/v1/devices/register`

Active member required. Registers an additional device and its first public key.

Request:

```json
{
  "device": {
    "name": "Work laptop",
    "os": "macOS",
    "model": "MacBook Pro",
    "publicKey": "<base64 or base64url, 16-4096 chars>",
    "alg": "p256"
  }
}
```

- `name` 1–100, `os` 1–60, `model` optional (trimmed to 100), `alg` is `x25519` or `p256`.
- Enforces `devices.maxPerMember` (default 5) with `409 device_limit`.

Response `201`: `{ "device": { ... } }` with `activeSessions: 0`. Appends a
`device.register` audit entry.

**Limitation:** the new device is not linked to the current session, and there is no endpoint
to rotate the key of an existing device. Registering a new device and revoking the old one is
the only supported key change.

### `POST /api/v1/devices/:id/revoke`

Active member required, **plus** `x-kinova-reauth`. Administrators may revoke any device;
non-admins only their own (`404 not_found` otherwise).

Request:

```json
{ "reason": "Lost phone" }
```

`reason` is 3–300 characters. Effects: device status becomes `revoked` with `revoked_at` and
`revoked_by_user_id`; every session bound to that device is revoked with reason
`device_revoked`; a `critical` audit entry records the reason and device name.

```json
{ "success": true, "data": { "revoked": true, "deviceId": "e1f0...", "revokedSessions": true } }
```

Already revoked: `409 device_already_revoked`. Missing reauth: `403 reauth_required`.

## Administrator keys

Administrator keys are **public** encryption keys used to wrap content keys in managed mode.
Private keys never leave the client and are never accepted by any endpoint.

### `GET /api/v1/admin/me`

Administrator required.

```json
{
  "success": true,
  "data": {
    "id": "77aa...",
    "email": "owner@example.com",
    "displayName": "Family Owner",
    "memberId": "1b2a...",
    "memberRole": "owner",
    "createdAt": "2026-11-01T09:00:00.000Z",
    "lastLoginAt": "2026-12-03T11:00:00.000Z",
    "activeKeyVersions": 2
  }
}
```

### `GET /api/v1/admin/keys`

Administrator required. Returns the caller's key versions, highest version first.

```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "aa01...",
        "version": 2,
        "publicKey": "<base64>",
        "alg": "x25519",
        "status": "active",
        "createdAt": "2026-12-01T10:00:00.000Z",
        "retiredAt": null
      }
    ]
  }
}
```

### `GET /api/v1/admin/keys/public`

Active family member required (not admin-only). Returns every **active** administrator key
version across the family, highest version first, with only `id`, `version`, `publicKey`, and
`alg`. Senders need this to build managed-mode admin envelopes.

### `POST /api/v1/admin/keys`

Administrator required. Registers a new key version for the caller.

Request:

```json
{ "publicKey": "<base64 or base64url, 32-4096 chars>", "alg": "x25519" }
```

- `publicKey` must match `^[A-Za-z0-9+/=_-]{32,4096}$`.
- `alg` is `x25519` or `p256`.
- The new version is `MAX(version) + 1` for this administrator; multiple active versions can
  coexist, and older ones must be retired explicitly.

Response `201` with the key object. Appends a `warning` `admin.key_register` audit entry.

### `POST /api/v1/admin/keys/:id/retire`

Administrator required, **plus** `x-kinova-reauth`.

Request:

```json
{ "reason": "Rotating after laptop replacement" }
```

`reason` is 10–500 characters. The key must belong to the caller (`404 not_found` otherwise).
Retiring the last active key returns `409 last_admin_key`. Already retired keys return
`{ "retired": true }` without side effects. Appends a `critical` audit entry.

### `GET /api/v1/admin/keys/:id/recovery`

Administrator required. Returns the recovery records for one of the caller's key versions.

```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "cc12...",
        "status": "recorded",
        "location": "Paper backup in the family safe",
        "note": "Sealed envelope",
        "createdAt": "2026-12-02T08:00:00.000Z",
        "lastVerifiedAt": null
      }
    ]
  }
}
```

### `POST /api/v1/admin/keys/:id/recovery`

Administrator required. Records where the private key is stored.

```json
{ "location": "Paper backup in the family safe", "note": "Sealed envelope" }
```

`location` is 3–200 characters; `note` is trimmed to 500 characters or `null`. Response `201`:
`{ "id": "...", "status": "recorded", "location": "..." }`.

**Limitations:** records are documentation only. The API never sets status `verified` or
`missing`, and `last_verified_at` stays `null`. Losing the private key makes managed-mode
content unreadable by that administrator; the server cannot recover it.