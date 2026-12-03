# API: Setup and Authentication

Base path: `/api/v1`. Conventions, envelope, and error codes are defined in
[API conventions](./README.md).

## 1. Public runtime discovery

`GET /api/v1/setup/public-config` — unauthenticated, safe before setup completes.

Returns the stable public installation identity and capability metadata that the
admin panel and Android client use to resolve the API. It never includes tokens,
credentials, storage details, account ids, private keys, or secrets.

```json
{
  "success": true,
  "data": {
    "schemaVersion": 1,
    "installationId": "kin_7QpV4mS1rXa9ZtB2",
    "apiVersion": "v1",
    "apiBaseUrl": "https://cloud.example.test",
    "environment": "production",
    "setup": { "completed": false },
    "capabilities": {
      "messaging": true,
      "files": true,
      "backups": true,
      "audit": true,
      "adminContentAccess": true,
      "e2ee": true,
      "directUpload": false,
      "scheduledJobs": false
    },
    "auth": { "login": true, "refreshCookie": true, "reauth": true, "deviceHeader": true }
  }
}
```

- `installationId` matches `^kin_[A-Za-z0-9_-]{16,}$`, is generated lazily once, and
  is preserved across updates and redeploys. It is independent of the Cloudflare
  account id.
- `apiBaseUrl` is the canonical HTTPS origin from `KINOVA_PUBLIC_API_URL`, or `null`
  when unset or unsafe (non-HTTPS, credentials, query, path, or fragment). The API
  never echoes an unsafe value.
- `environment` defaults to `production` and reflects `KINOVA_ENVIRONMENT`.
- CORS follows `KINOVA_ALLOWED_ORIGINS`; a separate-origin admin deployment must add
  its origin there.

## 2. Setup status

`GET /api/v1/setup/status` — unauthenticated.

Returns whether an account exists and whether a bootstrap token is usable.

```json
{
  "success": true,
  "data": {
    "setupCompleted": false,
    "bootstrapConfigured": true,
    "bootstrapExpiresAt": "2026-12-05T00:00:00Z"
  }
}
```

- `setupCompleted` is `true` as soon as any row exists in `users`.
- `bootstrapConfigured` is `true` only when `KINOVA_BOOTSTRAP_TOKEN_HASH` is set **and**
  `KINOVA_BOOTSTRAP_EXPIRES_AT` is not in the past.
- `bootstrapExpiresAt` echoes the environment value or `null`.

## 3. Bootstrap the first administrator

`POST /api/v1/setup/bootstrap` — unauthenticated, one time.

Request:

```json
{
  "token": "<plaintext bootstrap token, 16-200 chars>",
  "name": "Family Owner",
  "email": "owner@example.com",
  "password": "<12-256 chars>",
  "deviceLabel": "Owner laptop"
}
```

`deviceLabel` is optional; it defaults to `Setup browser` and is trimmed to 100 characters.

Response `201`:

```json
{
  "success": true,
  "data": {
    "user": { "id": "8f1c...", "email": "owner@example.com", "displayName": "Family Owner" },
    "member": { "id": "1b2a...", "role": "owner", "status": "active" },
    "admin": { "id": "77aa...", "status": "active" },
    "session": {
      "id": "3d9e...",
      "accessToken": "kva_...",
      "refreshToken": "kvr_...",
      "accessExpiresAt": "2026-12-03T12:30:00.000Z",
      "refreshExpiresAt": "2027-01-02T12:00:00.000Z"
    }
  }
}
```

Behavior and errors:

| Condition | Result |
| --- | --- |
| Any user already exists | `409 setup_completed` (checked before the token) |
| No hash configured | `503 setup_unavailable` |
| Expiry missing or passed | `403 bootstrap_expired` |
| Token does not match the configured digest | `403 bootstrap_invalid` plus a `denied` audit entry |
| More than 5 attempts in 15 minutes per IP | `429 rate_limited` with `details.retryAfterSeconds` |
| Invalid body | `400 validation_error`, `415`, or `400 invalid_json` |

Side effects: creates `users`, `family_members` (role `owner`, status `active`),
`admin_accounts` (status `active`), and `used_bootstrap_tokens` rows, then a session and a
`critical` `setup.bootstrap` audit entry.

**Limitation:** this session is not bound to a device. Register a device with
`POST /api/v1/devices/register` before sending messages or uploading attachments.

## 4. Login

`POST /api/v1/auth/login` — unauthenticated.

Request:

```json
{
  "email": "owner@example.com",
  "password": "<password>",
  "deviceLabel": "Pixel 9"
}
```

`deviceLabel` is optional and defaults to the truncated `User-Agent` (or `Unknown device`).
Login does not enforce the 12-character minimum; it verifies whatever is supplied against the
stored PBKDF2 record.

Response `200`:

```json
{
  "success": true,
  "data": {
    "user": { "id": "8f1c...", "email": "owner@example.com", "displayName": "Family Owner", "status": "active" },
    "member": { "id": "1b2a...", "role": "owner", "status": "active", "joinedAt": "2026-11-01T09:00:00.000Z" },
    "admin": { "id": "77aa...", "status": "active" },
    "session": {
      "id": "3d9e...",
      "accessToken": "kva_...",
      "refreshToken": "kvr_...",
      "accessExpiresAt": "2026-12-03T12:30:00.000Z",
      "refreshExpiresAt": "2027-01-02T12:00:00.000Z"
    }
  }
}
```

`member` and `admin` are `null` when the user has no such row.

The response also sets the rotating `kinova_refresh` cookie (`HttpOnly`,
`Path=/api/v1/auth`, `SameSite=Strict` same-origin / `None; Secure` cross-origin,
expiring with the refresh token). Browser clients keep only `accessToken` in memory
and rely on this cookie.

Errors:

- `401 invalid_credentials` — unknown email or wrong password. A `failed` row is written to
  `login_history`, the per-email and per-IP counters increment, and a `denied` audit entry is
  appended.
- `429 rate_limited` — the account reached `security.failedLoginLimit` (default 8) failures in
  15 minutes, or the IP reached 30.
- `403 account_disabled` — the password was correct but the user is disabled.
- `400 validation_error` — missing or malformed `email`/`password`.

Successful login clears the account failure counter, records a `success` row in
`login_history`, updates `admin_accounts.last_login_at` when applicable, and appends an
`auth.login` audit entry.

## 5. Refresh

`POST /api/v1/auth/refresh` — unauthenticated (the refresh token is the credential).

The refresh token may be sent in the JSON body **or** as the `kinova_refresh` cookie:

```json
{ "refreshToken": "kvr_..." }
```

When the token comes from the cookie, the request must include an allowlisted
`Origin`; otherwise it fails before rotation:

- `403 origin_required` — no `Origin` header with a cookie token.
- `403 origin_not_allowed` — the `Origin` is neither the API origin nor in
  `KINOVA_ALLOWED_ORIGINS`.

Response `200`:

```json
{
  "success": true,
  "data": {
    "session": {
      "id": "3d9e...",
      "accessToken": "kva_...",
      "refreshToken": "kvr_...",
      "accessExpiresAt": "2026-12-03T13:00:00.000Z",
      "refreshExpiresAt": "2027-01-03T12:30:00.000Z"
    }
  }
}
```

Rotation replaces both hashes on the same session row and sets a new
`kinova_refresh` cookie; the presented refresh token is no longer valid afterwards.

Errors: `401 invalid_refresh_token`, `401 session_revoked`, `401 refresh_expired`,
`401 account_disabled`, `400 validation_error` (min 16, max 200 characters).

## 6. Logout

`POST /api/v1/auth/logout` — bearer token, or the `kinova_refresh` cookie.

With a bearer token it revokes the **current** session. Without one it revokes the
session referenced by the refresh cookie, which requires an allowlisted `Origin`
(`403 origin_required` / `403 origin_not_allowed`). It always clears the cookie.

```json
{ "success": true, "data": { "revoked": true } }
```

## 7. Logout everywhere

`POST /api/v1/auth/logout-all` — Bearer required.

Revokes every non-revoked session for the authenticated user with reason `logout_all` and
appends an audit entry with severity `warning`.

```json
{ "success": true, "data": { "revoked": true } }
```

## 8. Current identity

`GET /api/v1/auth/me` — Bearer required.

```json
{
  "success": true,
  "data": {
    "user": { "id": "8f1c...", "email": "owner@example.com", "displayName": "Family Owner", "status": "active" },
    "member": {
      "id": "1b2a...",
      "role": "owner",
      "status": "active",
      "joinedAt": "2026-11-01T09:00:00.000Z",
      "lastActiveAt": "2026-12-03T11:58:00.000Z",
      "note": null
    },
    "admin": { "id": "77aa...", "status": "active", "createdAt": "2026-11-01T09:00:00.000Z", "lastLoginAt": "2026-12-03T11:00:00.000Z" },
    "session": { "id": "3d9e...", "deviceLabel": "Owner laptop", "createdAt": "2026-12-03T11:00:00.000Z", "lastActiveAt": "2026-12-03T11:58:00.000Z" }
  }
}
```

`member` and `admin` are `null` if the user holds no such row.

## 9. List sessions

`GET /api/v1/auth/sessions` — Bearer required.

Returns live sessions (not revoked, refresh not expired), newest activity first. Not paginated.

```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "3d9e...",
        "deviceLabel": "Owner laptop",
        "ip": "203.0.113.10",
        "createdAt": "2026-12-03T11:00:00.000Z",
        "lastActiveAt": "2026-12-03T11:58:00.000Z",
        "accessExpiresAt": "2026-12-03T12:30:00.000Z",
        "current": true
      }
    ]
  }
}
```

## 10. Revoke a session

`DELETE /api/v1/auth/sessions/:id` — Bearer required.

Only the caller's own sessions can be revoked; another user's session id returns
`404 not_found`. Revokes with reason `revoked_by_user`, appends a `warning` audit entry, and
returns `{ "revoked": true }`.

## 11. Login history

`GET /api/v1/auth/login-history` — Bearer required.

Query: `page` (default 1), `pageSize` (default 20, maximum 100).

```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "9a1b...",
        "at": "2026-12-03T11:58:00.000Z",
        "ip": "203.0.113.10",
        "userAgent": "Mozilla/5.0 ...",
        "result": "success",
        "note": null
      }
    ]
  },
  "meta": { "page": 1, "pageSize": 20, "total": 41 }
}
```

Failed attempts carry `result: "failed"` and `note: "invalid_credentials"`.

## 12. Reauthenticate

`POST /api/v1/auth/reauth` — Bearer required.

Request:

```json
{ "password": "<current password>" }
```

Response `200`:

```json
{
  "success": true,
  "data": {
    "reauthToken": "kar_...",
    "expiresAt": "2026-12-03T12:05:00.000Z"
  }
}
```

Use the token as `x-kinova-reauth` on sensitive endpoints. It is bound to the current session,
valid for `security.reauthTtlMinutes` (default 5), and consumed on first successful use.

Errors:

- `401 invalid_credentials` — wrong password, also audited with result `denied`.
- `429 rate_limited` — more than 5 attempts in 15 minutes for this user.
- `403 reauth_required` / `403 reauth_invalid` / `403 reauth_used` / `403 reauth_expired` —
  returned by the **consuming** endpoints, not by this one.

**Limitation:** there is no password change, password reset, email verification, or
multi-factor flow. A user who cannot authenticate must be handled outside this API.