# Kinova Backend and API Architecture

> Status: Phase 2 now implements a real, usable backend in `services/core-api`. This document describes the code as it exists, not an aspirational design. For HTTP routes see the [API reference](../api/README.md); for the security model see [security architecture](../security/architecture.md). The machine-readable contract is [openapi.yaml](../../api/openapi.yaml).

- [فارسی](../../fa/architecture/backend.md)
- [Cloudflare deployment](../deployment/cloudflare.md)

## Layers

```text
services/core-api/src/
├── index.ts            # Worker entry; health and delegation to api/index.ts
├── api/
│   ├── index.ts        # Registers every route under /api/v1
│   ├── router.ts       # Path/method matching, params, 405/404
│   ├── http.ts         # CORS, success/error envelope, input validation, pagination
│   ├── auth.ts         # Tokens, sessions, requireAuth/requireAdmin/requireReauth
│   ├── db.ts           # D1 helpers: queryAll/queryFirst/execute/batch/statement
│   ├── audit.ts        # Append-only SHA-256 hash chain
│   ├── settings-catalog.ts # Setting catalog and value validation
│   ├── storage-providers.ts # Storage provider catalog and handlers
│   └── routes/         # setup, auth, members, invitations, devices,
│                       # admin-keys, conversations, attachments, storage,
│                       # settings, backups, monitoring, audit
└── testing/            # Harness: real Worker + node:sqlite D1 adapter + fake R2
```

Every request passes through: CORS → D1 binding check → bearer authentication → membership/role checks → (sensitive operations) re-auth token → explicit input validation → (messaging) idempotency → transactional D1 business logic → audit append → `{success,data,meta}` or `{success:false,error}`.

Routes are grouped under `/api/v1`: `setup`, `auth`, `members`, `invitations`, `devices`, `admin`, `conversations`, `messages`, `attachments`, `storage`, `settings`, `backups`, `monitoring`, `audit`.

## Data model (versioned migrations)

Migrations are additive and non-destructive: `0001_files.sql`, `0002_core_api.sql`, `0003_attachment_envelopes.sql`. Current tables:

| Area | Tables |
| ---- | ------ |
| Identity and sessions | `users`, `family_members`, `admin_accounts`, `sessions`, `login_history`, `reauth_tokens`, `rate_limits`, `used_bootstrap_tokens` |
| Invitations and devices | `invitations`, `devices`, `device_keys` |
| Messaging | `conversations`, `conversation_members`, `messages`, `message_key_envelopes`, `message_receipts`, `idempotency_keys` |
| Managed cryptography | `admin_key_versions`, `key_recovery_records`, `admin_access_logs`, `encryption_mode_history` |
| Files and storage | `attachments`, `attachment_key_envelopes`, `storage_providers`, `storage_objects`, `storage_migrations`, `files` |
| Settings and backups | `system_settings`, `setting_history`, `backup_jobs`, `backup_versions`, `backup_policies` |
| Monitoring and audit | `audit_logs`, `system_events`, `api_errors` |

Foreign keys, indexes, and unique constraints live in the migrations; the test adapter enables `PRAGMA foreign_keys = ON`. Bulk content is not stored in D1; D1 holds metadata and key envelopes while encrypted bytes live in the storage provider.

## Identity, sessions, and tokens

- User identity (`users`) is separate from family membership (`family_members`) and administrator identity (`admin_accounts`); one user can be both a family member and an administrator.
- Sign-in uses email/password with strong hashing (Web Crypto PBKDF2) and constant-time comparison; passwords and tokens are never logged.
- Access tokens default to 30 minutes (`KINOVA_ACCESS_TTL_SECONDS`); refresh tokens default to 30 days (`KINOVA_REFRESH_TTL_SECONDS`). Every refresh rotates the token and issues a new session.
- `logout` revokes the current session and `logout-all` revokes every session for the user. Sign-in history is recorded in `login_history` and failed-attempt limiting uses `rate_limits` (default 8 attempts per 15 minutes, tunable via `security.failedLoginLimit`).
- Sensitive operations require a single-use `x-kinova-reauth` token obtained from `POST /api/v1/auth/reauth`; it is invalidated after use.
- First-run bootstrap works only through an expiring one-time token. After use the token is invalidated in `used_bootstrap_tokens`; there are no default credentials.

## Messaging and key envelopes

Content is always encrypted. The server stores only each recipient's key envelope; the administrator private key never appears in D1, Worker secrets, or public APIs.

- **Exact envelope coverage:** every active device of every conversation member must have an envelope (`envelope_coverage`). Duplicate recipients are rejected.
- **Managed mode:** in addition to device envelopes, every active administrator key version must be covered (`admin_envelope_coverage`). Administrators decrypt content client-side with their private key.
- **E2EE mode:** admin envelopes are forbidden (`e2ee_admin_envelope_forbidden`); neither the server nor administrators can decrypt. Any admin access to E2EE content is rejected with `403 admin_access_denied_e2ee`.
- **Every message records its mode and key version.** Changing mode through `POST /api/v1/settings/encryption-mode` (re-auth + reason) affects only new messages; old messages keep their recorded mode. History is kept in `encryption_mode_history`.
- **Managed admin access** requires re-auth, a 10–500 character reason, conversation membership, and an active device; each event is recorded in `admin_access_logs` and the audit log (`admin.content.view`). Bulk access returns only Managed content, otherwise `409 no_managed_content`.
- **Server-side search is unsupported** because content is encrypted; the endpoint returns `422 server_search_unsupported`.
- Message sends support `Idempotency-Key`: a SHA-256 fingerprint over method, path, and body. A repeat with the same key and body replays the stored response; a different body with the same key gets `409 idempotency_conflict`.

## Files and storage

- Attachment lifecycle: `pending` → `stored` → (`archived` | `orphan` | `deleted`). It covers upload authorization, metadata registration, byte upload with a mandatory `Content-Length` equal to the authorized size, checksum verification (server-side up to 8 MiB, otherwise a client header), message attachment, archive/restore, soft delete, and provider migration.
- Attachments inherit the message encryption mode; admin access to E2EE files is blocked, while Managed files require re-auth, reason, and an active device and return `x-kinova-admin-envelopes`.
- Provider catalog: `sp-google-drive` (default; not "connected" without credentials), `sp-cloudflare-r2` (connected when `KINOVA_MEDIA` is bound), and `sp-sftp` / `sp-s3`, which are explicitly reported as `unsupported`. Unsupported capabilities never return fake success; an unknown R2 quota is reported as `null`.
- Worker limits: server-side checksum up to 8 MiB, buffered migration up to 20 MiB. Larger files need a future streaming path; see [Current limitations](#current-limitations).

## Settings, backups, monitoring, and audit

- **Settings:** a central catalog of 23 keys across general, membership, devices, security, encryption, messaging, files, backup, retention, cleanup, transfer, notifications, quota, and monitoring. `GET/PATCH /api/v1/settings` and the per-key route validate type/range/options and record every change in `setting_history` and the audit log (`settings.change`). Changing `encryption.mode` is allowed only through `settings/encryption-mode` (`400 dedicated_endpoint_required` from the generic PATCH).
- **Backups:** payloads are AES-256-GCM encrypted with `KINOVA_BACKUP_KEY`, SHA-256 checksums are recorded, and verify/preview/restore exist. Scopes: settings, members, devices. Restore supports only `settings` and requires re-auth, a reason, and the literal confirmation `RESTORE`; other scopes get `422 restore_scope_unsupported`. The administrator private key is never plaintext in backups. No scheduler runs (`scheduleRunner: false`); the policy is stored but not executed automatically.
- **Monitoring:** only measured data is shown (member/conversation counters, D1 probe, provider state, derived alerts). Alerts, events, errors, and admin access logs read from real tables.
- **Audit:** an append-only hash chain using `SHA-256(prevHash|id|at|actorType|actorId|action|targetType|targetId|result|severity|detailJson)`. `GET /api/v1/audit/verify` recomputes the chain and returns `valid:false` plus `brokenAt` on tampering. CSV export includes a BOM and is itself audited.

## Current limitations

- Admin panel pages still run on mock data; the typed API client with mock/real separation is built and tested, but page integration is outside this phase.
- No server-side message search (by design, content is encrypted).
- No automatic backup scheduler; manual runs only.
- Restore only supports the `settings` scope.
- File migration cannot exceed 20 MiB through the Worker.
- SFTP and S3 providers are unsupported and reported honestly.
- Google Drive does not connect without real credentials; none were configured in this phase.
- No realtime (WebSocket/SSE) or push channel exists; clients poll.
- No email transport; `notifications.auditDigest` has no effect yet.
- The Android app was not rewritten this phase and client-side crypto lives outside this repository; the server only distributes authorized envelopes.
- No real Cloudflare deployment or npm publish happened in this phase.

## Related

- [API reference](../api/README.md)
- [Security architecture](../security/architecture.md)
- [Cloudflare deployment](../deployment/cloudflare.md)
- [openapi.yaml](../../api/openapi.yaml)