# Kinova Security Architecture

> Scope: the security behavior implemented in `services/core-api` in this checkout. This is
> a description of code, not a security certification. Known gaps are listed at the end.

Related documents:

- [Backend architecture](../architecture/backend.md)
- [Cloudflare deployment](../deployment/cloudflare.md)
- [API conventions](../api/README.md)

## 1. Bootstrap: one-time setup token

A fresh deployment has no accounts. The only way to create the first administrator is
`POST /api/v1/setup/bootstrap`, guarded by a token that the operator generates and hashes
before deployment.

Controls in `routes/setup.ts`:

- The operator supplies `KINOVA_BOOTSTRAP_TOKEN_HASH`, a lowercase SHA-256 hex digest of the
  token, and `KINOVA_BOOTSTRAP_EXPIRES_AT`, an ISO timestamp. The plaintext token is never
  stored in the Worker.
- The request body carries the plaintext token (16–200 characters). The Worker hashes it
  with SHA-256 and compares it with the configured digest using a constant-time comparison
  over the hashes.
- If no hash is configured, setup returns `503 setup_unavailable`. If the expiry is missing
  or in the past, it returns `403 bootstrap_expired`.
- If any row exists in `users`, setup returns `409 setup_completed` before the token is even
  compared. This is the primary one-time guarantee.
- The consumed token hash is also recorded in `used_bootstrap_tokens` with the created user.
- Attempts are rate limited to 5 per 15 minutes per client IP (`429 rate_limited`).
- A wrong token writes a `setup.bootstrap` audit entry with result `denied`.

On success the Worker creates, in one D1 batch, the `users` row (PBKDF2 password), an
`active` `family_members` row with role `owner`, an `active` `admin_accounts` row, and the
`used_bootstrap_tokens` row, then issues a session and a `critical` audit entry.

**Limitation:** the token expiry is a static environment value. There is no endpoint to
reissue a bootstrap token, and no password-recovery flow exists for a deployment whose only
administrator loses access.

## 2. Password hashing

`src/api/password.ts` implements PBKDF2-HMAC-SHA-256 through WebCrypto:

- 210,000 iterations, random 16-byte salt, 256-bit derived key.
- Hash, salt, and iteration count are stored hex-encoded in `users`.
- Verification recomputes the derivation and compares bytes in constant time.
- Passwords must be 12–256 characters (`requirePassword`); no composition rules are enforced.
- Invited users get `password_hash = '!'`, `password_salt = ''`, `password_iterations = 1`,
  a value that can never match a derivation, so an invitation cannot be signed into until it
  is redeemed and a real password is set.

**Limitation:** there is no password change endpoint, no password reset, and no breached
password check.

## 3. Tokens: formats, storage, rotation

| Token | Format | Storage | Lifetime |
| --- | --- | --- | --- |
| Access token | `kva_` + 32 random base64url characters | SHA-256 hash in `sessions.access_token_hash` | `KINOVA_ACCESS_TTL_SECONDS`, default 1800 s |
| Refresh token | `kvr_` + 32 random characters | SHA-256 hash in `sessions.refresh_token_hash` | `KINOVA_REFRESH_TTL_SECONDS`, default 2,592,000 s (30 days) |
| Reauthentication token | `kar_` + 32 random characters | SHA-256 hash in `reauth_tokens.token_hash` | `security.reauthTtlMinutes` setting, default 5 min (catalog range 1–30) |
| Invitation token | `kin_` + 32 random characters | SHA-256 hash in `invitations.token_hash` | `expiresInHours` 1–720, or `membership.inviteTtlHours` |
| Invitation code | `XXXX-XXXX` from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` | Plain in `invitations.code` | Same as the invitation |

Random tokens are produced with `crypto.getRandomValues`; no token plaintext is persisted.
Bearer parsing accepts `Authorization: Bearer <token>` case-insensitively.

Session lifecycle (`src/api/auth.ts`):

- `POST /api/v1/auth/refresh` rotates **both** the access and refresh hashes in place on the
  same session row and extends both expiries. The previous refresh token stops working
  immediately.
- `authenticate()` rejects revoked sessions (`401 session_revoked`), expired access tokens
  (`401 session_expired`), and disabled users (`401 account_disabled`).
- `POST /api/v1/auth/logout` revokes the current session with reason `logout`;
  `POST /api/v1/auth/logout-all` revokes every live session for the user with reason
  `logout_all`; `DELETE /api/v1/auth/sessions/:id` revokes one owned session with reason
  `revoked_by_user`.
- Session activity timestamps are touched at most once per minute, and touch failures never
  fail the request.

## 4. Step-up authentication (reauth)

Sensitive operations require a fresh password proof, delivered as the `x-kinova-reauth`
header:

- `POST /api/v1/auth/reauth` verifies the current password (5 attempts per 15 minutes per
  user), creates a single-use reauth token bound to the user **and** the current session, and
  returns `{ reauthToken, expiresAt }`.
- `requireReauth` hashes the presented token and checks: the row exists, `user_id` matches,
  `session_id` matches, `used_at` is null, and `expires_at` is in the future. It then marks
  the token used, so a second use fails with `403 reauth_used`.
- Failure codes: `reauth_required` (header missing), `reauth_invalid`, `reauth_used`,
  `reauth_expired`.

Operations requiring reauth: device revoke, admin key retire, conversation admin access,
attachment admin access, attachment migration, encryption-mode change, backup restore, and
storage provider disconnect.

## 5. Device binding and revocation

Devices are first-class records with their own public keys:

- Each device registers a name, OS, optional model, a public key (16–4096 characters), and
  an algorithm restricted to `x25519` or `p256` (`src/api/device-input.ts`).
- `x-kinova-device` is required by message send, receipts, attachment authorize, attachment
  upload, attachment key submission, and every reauth-protected admin content call.
  `requireDevice` verifies the device exists, belongs to the caller's member row, and is
  `active`; otherwise `404 device_not_found`, `403 forbidden`, or `403 device_revoked`.
- Message listing and attachment metadata treat the device header as optional: without it,
  `ciphertext` is returned as `null` and no envelope is attached.
- Devices per member are capped by `devices.maxPerMember` (default 5), enforced at register
  and invite redemption with `409 device_limit`.
- Revoking a device (`POST /api/v1/devices/:id/revoke`) requires reauth plus a reason,
  marks the device `revoked`, and revokes every session bound to that device with reason
  `device_revoked`. The audit entry has severity `critical`.
- Suspending a member revokes all of the member's active devices and all of the member's
  sessions in the same batch.

Device keys can be updated today only by registering a new device; there is no key-rotation
endpoint for an existing device.

## 6. Rate limiting

`src/api/rate-limit.ts` uses the `rate_limits` table with fixed windows keyed by
`key + window_start`:

| Scope | Key | Limit | Window |
| --- | --- | --- | --- |
| Setup bootstrap | `setup:<ip>` | 5 | 15 min |
| Login failures per account | `login-fail:email:<email>` | `security.failedLoginLimit`, default 8 | 15 min |
| Login failures per IP | `login-fail:ip:<ip>` | 30 | 15 min |
| Reauth | `reauth:<user id>` | 5 | 15 min |
| Invitation validate | `invite-validate:<ip>` | 60 | 15 min |
| Invitation redeem | `invite-redeem:<ip>` | 10 | 15 min |

Login checks are `peek` reads before password verification and increments after failure; a
successful login clears the account counter. Client IP comes from `cf-connecting-ip`; when
absent, the literal key `unknown` is shared by all such callers.

**Limitation:** these are per-Worker-instance D1 counters, not Cloudflare's edge rate limiter.
They bound brute force but do not prevent distributed traffic from consuming D1 writes.

## 7. Authorization and IDOR defenses

The API never trusts a path or body identifier without an ownership or membership query:

- `requireAuth` loads the session join and derives user, member, and admin context.
  `requireAdmin` requires an `active` `admin_accounts` row; `requireActiveMember` requires an
  `active` `family_members` row.
- Conversation endpoints check `conversation_members` with `left_at IS NULL` before returning
  or mutating anything; a non-member receives `404 not_found` rather than `403` for reads and
  updates, so conversation existence is not confirmed.
- Administrator content access additionally requires the admin to be a **member of that
  conversation**; otherwise `403 forbidden`. This applies to both messages and attachments.
- Messages can only be attached to the caller's own message (`sender_member_id` check), and
  attachments can only be bound by their uploader, in the same conversation, with the same
  encryption mode.
- Session revocation checks `user_id` ownership. Admin key retire and recovery endpoints check
  `admin_account_id` ownership. Recovery record creation checks the key belongs to the caller.
- Device listing and retrieval filter by the caller's member id unless the caller is an
  active admin; requesting another member's devices returns `403`.
- Member creation, invitation creation and revocation, settings, storage provider
  administration, backups, monitoring, audit, and orphan cleanup are admin-only.
- Member records that are `suspended` are hidden from non-admin reads (`404`), while admins
  still see them.
- Administrator access to messages or files rejects E2EE content
  (`403 admin_access_denied_e2ee`) and requires an actual admin key envelope
  (`409 no_admin_envelope`), which managed-mode senders were forced to produce.
- The last active owner cannot be demoted (`409 last_owner`), the owner cannot be suspended
  (`409 owner_required`), the last conversation administrator cannot be removed
  (`409 last_admin`), and the last active admin key cannot be retired (`409 last_admin_key`).

**Limitation:** there is no per-member or per-conversation rate limit, no IP allowlist, and no
request signing. Authorization is entirely session-based.

## 8. Audit hash chain

Every mutating operation appends to `audit_logs` through `appendAudit`
(`src/api/audit.ts`). The hash is SHA-256 over the pipe-joined tuple:

```
prev_hash | id | at | actor_type | actor_id | action | target_type | target_id | result | severity | detail_json
```

`GET /api/v1/audit/verify` recomputes each hash and checks that `prev_hash` matches the
previous row's `hash`, for the newest N rows (default 2,000, maximum 20,000). It reports
`valid`, `partial`, `brokenAt` (`hash_mismatch`, `broken_link`, or `unexpected_first_link`),
and the first/last sequence numbers. Any in-place edit of an audited field breaks
verification from that row forward.

**Limitation:** the chain is tamper-evident, not tamper-proof. A writer with direct D1 access
could rewrite the whole chain. The source comment also notes that concurrent appends could
read the same previous hash and fork the chain.

## 9. Administrator private keys

Private keys never reach the server:

- `admin_key_versions` stores only `public_key`, `alg`, version, and status.
- `POST /api/v1/admin/keys` accepts base64/base64url public keys only. There is no field for,
  and no storage of, a private key, passphrase, or seed.
- `key_recovery_records` stores a human-readable `location` (3–200 characters) and an
  optional note recording **where** the private key is kept, not the key itself. The API only
  writes status `recorded`; `verified` and `missing` exist in the schema but are never set by
  any route.
- Backup exports include `admin_key_versions.public_key` and recovery records, never private
  material. The `backup.includeKeyRecords` setting is described in the catalog as public
  metadata only.

**Limitation:** losing the private key makes managed-mode content unreadable to that
administrator; the server cannot recover it, and the recovery records are documentation only.

## 10. E2EE guarantees

In `e2ee` mode the server:

- Rejects any `admin_key` envelope on messages and attachments
  (`e2ee_admin_envelope_forbidden`), so no key material that an administrator holds is ever
  stored for that content.
- Refuses administrator content access for E2EE messages and files
  (`admin_access_denied_e2ee`).
- Still enforces that every active device of every conversation member receives an envelope.
- Never decrypts message or attachment content; it stores and returns ciphertext plus
  wrapped keys.
- Refuses server-side search unconditionally (`422 server_search_unsupported`).

What the server still sees in E2EE mode: sender and recipient membership, timestamps,
message kind, ciphertext length, attachment name, MIME type, size, checksums, device and key
identifiers, and all audit metadata.

**Limitation:** device public keys are accepted as supplied. The server does not verify
proof of possession, attestation, or that a device actually holds the private key matching
the registered public key. A malicious client could register a key it does not control,
which affects only its own ability to decrypt.

## 11. CORS allowlist

`corsHeaders()` in `src/api/http.ts` compares the request `Origin` against the comma-split
`KINOVA_ALLOWED_ORIGINS` list. Behavior:

- Empty list or non-matching origin: no CORS headers and no `Access-Control-Allow-Origin`.
- Preflight `OPTIONS` with no origin or a disallowed origin: `403`.
- Allowed preflight: `204` with `access-control-allow-origin: <origin>`,
  `access-control-allow-methods: GET, POST, PATCH, PUT, DELETE, OPTIONS`,
  `access-control-allow-headers: authorization, content-type, x-kinova-device,
  x-kinova-reauth, idempotency-key, x-kinova-file-name, x-kinova-checksum`,
  `access-control-max-age: 600`, and `vary: origin`.
- Matching requires an exact string match; there is no wildcard or subdomain matching.

**Limitation:** CORS is a browser control, not authentication. Any non-browser client can
call the API directly; bearer tokens and permission checks are the real boundary.

## 12. Secret and variable inventory

Set these with `wrangler secret put <NAME>` unless noted as a plain variable.
See [Cloudflare deployment](../deployment/cloudflare.md#5-configure-worker-secrets) for the
commands.

| Name | Required | Purpose |
| --- | --- | --- |
| `KINOVA_BOOTSTRAP_TOKEN_HASH` | For first setup | SHA-256 hex digest of the one-time setup token. |
| `KINOVA_BOOTSTRAP_EXPIRES_AT` | For first setup | ISO timestamp after which setup is refused. |
| `KINOVA_BACKUP_KEY` | For backups | Base64 of exactly 32 bytes, used as the AES-GCM backup key. |
| `KINOVA_ALLOWED_ORIGINS` | For browser clients | Comma-separated exact origins for CORS. |
| `GOOGLE_CLIENT_ID` | For Google Drive | OAuth client id. |
| `GOOGLE_CLIENT_SECRET` | For Google Drive | OAuth client secret. |
| `GOOGLE_REFRESH_TOKEN` | For Google Drive | Long-lived refresh token for the storage account. |
| `GOOGLE_REDIRECT_URI` | No | Defaults to `http://127.0.0.1/oauth/google/callback`. |
| `GOOGLE_DRIVE_FOLDER` | No | Folder name, default `Kinova`. |
| `KINOVA_MAX_UPLOAD_BYTES` | No | Hard byte ceiling for attachments, default 250 MiB. |
| `KINOVA_ACCESS_TTL_SECONDS` | No | Access token lifetime, default 1800. |
| `KINOVA_REFRESH_TTL_SECONDS` | No | Refresh token lifetime, default 2,592,000. |
| `KINOVA_ADMIN_TOKEN` | Legacy only | Static bearer token for the `/files` and `/storage/status` routes. Do not set unless those legacy routes are needed. |
| `KINOVA_ENVIRONMENT`, `SERVICE_VERSION`, `GIT_SHA`, `GIT_REF` | No | Build metadata reported by `/health` and `/version`. Not secrets. |

Unused-but-declared variables in `version.ts`: `KINOVA_REAUTH_TTL_SECONDS`,
`KINOVA_QUOTA_WARN_PERCENT`, and `KINOVA_QUOTA_CRITICAL_PERCENT`. The code reads the
`security.reauthTtlMinutes` and `quota.warnPercent` settings instead, and the critical quota
threshold is hard-coded at 95%.

## 13. Known limitations

- No password change, password reset, email verification, or mail transport.
- No multi-factor authentication and no WebAuthn.
- No automatic encryption-mode migration tool: existing content keeps its recorded mode.
- No scheduled backup runner, so "policy" scheduling is advisory only.
- Restore is settings-only; full data restore requires D1 Time Travel outside the API.
- Attachment migration is capped at 20 MiB through the Worker; backups at 25 MiB for
  verify/restore.
- No server-side plaintext search; the search endpoint always returns `422`.
- No server-side virus scanning, content-type sniffing, or image re-encoding of uploads.
  MIME types are allowlisted but bytes are not inspected.
- Device public keys are not attested, and device headers are identifiers rather than
  cryptographic proof of key possession.
- Audit chain is tamper-evident only, and concurrent appends could theoretically fork it.
- Rate limiting is fixed-window and D1-backed; there is no distributed or edge limiter.
- The mock-driven admin panel does not yet exercise any of these controls from a browser.