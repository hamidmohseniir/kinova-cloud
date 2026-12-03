# Deploying Kinova on Cloudflare

> This is a documentation-only runbook for deploying the `core-api` Worker by hand. Nothing in
> this repository was deployed while writing it, and no live Cloudflare account was touched.
> Every command below is a procedure to follow, not a record of an executed deployment.

Related documents:

- [Backend architecture](../architecture/backend.md)
- [Security architecture](../security/architecture.md)
- [API conventions](../api/README.md)

## 0. Current state and version

- The repository version remains **0.1.1** (`package.json`). This guide does not bump it.
- The checked-in `services/core-api/wrangler.jsonc` is a local placeholder: worker name
  `core-api`, compatibility date `2026-12-01`, one D1 binding `KINOVA_DB` pointing at
  `kinova-core-dev` with `database_id: "REPLACE_WITH_D1_DATABASE_ID"`, and no R2 binding.
- The deployment engine in `installer/` can generate its own Worker configuration. This guide
  describes the manual Wrangler path only.
- Version strings are not fully consistent across the tree: `package.json` says `0.1.1`,
  while `services/core-api/package.json` and the per-component versions in
  `deploy/manifest.json` still say `0.1.0`. `/version` reports whatever
  `SERVICE_VERSION` is set to, falling back to `0.1.0`.

## 1. Prerequisites

- Node.js 24 and npm 11 or newer (see `.nvmrc` and `package.json` engines).
- A Cloudflare account with Workers, D1, and R2 available on the plan you intend to use.
- Wrangler 4.170.0 (already a dependency of this repository).
- A scoped Cloudflare API token or an interactive `wrangler login`. Do not use the Global API
  Key.
- A generated bootstrap token of at least 16 characters, kept out of shell history where
  possible.

Install dependencies and authenticate:

```bash
npm ci
cd services/core-api
npx wrangler login
# or, non-interactively:
export CLOUDFLARE_API_TOKEN="<scoped token>"
```

## 2. Create the D1 database

```bash
cd services/core-api
npx wrangler d1 create kinova-core
```

Wrangler prints a `database_id`. Put it into `wrangler.jsonc`, replacing the placeholder, and
adjust `database_name` if you chose a different name:

```jsonc
"d1_databases": [
  {
    "binding": "KINOVA_DB",
    "database_name": "kinova-core",
    "database_id": "<the real id>"
  }
]
```

## 3. Apply migrations

The migrations directory contains, in order:

1. `0001_files.sql` — legacy `files` index.
2. `0002_core_api.sql` — the core schema (users, members, sessions, conversations, messages,
   envelopes, attachments, settings, backups, audit, monitoring).
3. `0003_attachment_envelopes.sql` — per-attachment key envelopes.

Apply them to the remote database:

```bash
cd services/core-api
npx wrangler d1 migrations apply kinova-core --remote
```

Wrangler records applied migrations in its own `d1_migrations` table. The automated deployment
engine uses a separate bookkeeping table (`kinova_migrations`) and the D1 HTTP API; pick one
mechanism per database and do not run both against the same database.

Check what is applied:

```bash
npx wrangler d1 migrations list kinova-core --remote
```

## 4. Create the media bucket (optional but needed for R2)

```bash
npx wrangler r2 bucket create kinova-media
```

Add the binding to `wrangler.jsonc` (the checked-in file does not have it):

```jsonc
"r2_buckets": [
  { "binding": "KINOVA_MEDIA", "bucket_name": "kinova-media" }
]
```

Keep the bucket private. The Worker addresses objects under the `kinova/` prefix and never
serves public URLs.

If you use Google Drive instead, you may skip the bucket. The provider catalog marks
Google Drive as the default provider; R2 shows as `disconnected` unless the binding exists.

## 5. Configure Worker secrets

Generate the bootstrap token hash with Node (the Worker expects lowercase SHA-256 hex):

```bash
export KINOVA_BOOTSTRAP_TOKEN="$(node -e "process.stdout.write(require('crypto').randomBytes(24).toString('base64url'))")"
node -e "const c=require('crypto');process.stdout.write(c.createHash('sha256').update(process.argv[1]).digest('hex'))" "$KINOVA_BOOTSTRAP_TOKEN"
```

Store the plaintext token somewhere safe until you finish the bootstrap step, then discard it.
Upload the digest and the other secrets from `services/core-api`:

```bash
npx wrangler secret put KINOVA_BOOTSTRAP_TOKEN_HASH
npx wrangler secret put KINOVA_BOOTSTRAP_EXPIRES_AT
npx wrangler secret put KINOVA_ALLOWED_ORIGINS
npx wrangler secret put KINOVA_MAX_UPLOAD_BYTES      # optional, default 250 MiB
```

- `KINOVA_BOOTSTRAP_EXPIRES_AT` must be an ISO timestamp such as `2026-12-05T00:00:00Z`.
- `KINOVA_ALLOWED_ORIGINS` is a comma-separated list of exact browser origins, for example
  `https://admin.example.com`. Without it, browser preflights are refused with `403`.

Generate and store the backup key (base64 of exactly 32 random bytes; the Worker rejects any
other length):

```bash
node -e "process.stdout.write(require('crypto').randomBytes(32).toString('base64'))"
npx wrangler secret put KINOVA_BACKUP_KEY
```

Without `KINOVA_BACKUP_KEY`, `POST /api/v1/backups/run` returns `503 backup_key_missing` and no
backup is written. Backups are encrypted with AES-GCM; plaintext exports never exist.

Google Drive provider secrets (only if Drive is the storage provider):

```bash
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put GOOGLE_REFRESH_TOKEN
# optional:
npx wrangler secret put GOOGLE_REDIRECT_URI
npx wrangler secret put GOOGLE_DRIVE_FOLDER
```

Optional TTL overrides: `KINOVA_ACCESS_TTL_SECONDS` (default 1800) and
`KINOVA_REFRESH_TTL_SECONDS` (default 2,592,000). Do not set `KINOVA_ADMIN_TOKEN` unless you
intend to use the legacy `/files` routes.

Secrets are write-only from the CLI's perspective; re-putting a name replaces its value.
There is no rotation workflow beyond re-putting values and redeploying.

## 6. Deploy the Worker

From `services/core-api`:

```bash
npx wrangler deploy
```

`wrangler.jsonc` sets `name: "core-api"`, `main: "src/index.ts"`, compatibility date
`2026-12-01`, and Workers observability. Adjust `name` if you need a unique Worker name in
your account, and remember that the name affects the `workers.dev` URL Cloudflare assigns.

Not covered by this guide and not implemented in the repository: custom domains, routes, DNS,
TLS provisioning, rollback, and resource deletion.

## 7. Verify the deployment

Replace `<worker-url>` with the URL Wrangler prints (for example
`https://core-api.<subdomain>.workers.dev`).

```bash
curl -sS <worker-url>/health
curl -sS -i <worker-url>/ready
curl -sS <worker-url>/version
curl -sS <worker-url>/api/v1/setup/status
```

Expected shapes:

- `GET /health` → `200` with `status: "ok"`, `service: "kinova-core-api"`, `version`,
  `environment`, `checkedAt`.
- `GET /ready` → `200` with `status: "ready"` and `checks.database: "ok"`, or `503` with
  `status: "not-ready"` and `checks.database` set to `unavailable` or `failed`. The `503`
  case means the `KINOVA_DB` binding is missing or D1 rejected `SELECT 1`.
- `GET /version` → `service`, `version`, `apiVersion: 1`, `updateContractVersion: 1`, and
  `build { sha, ref, environment }`.
- `GET /api/v1/setup/status` → `{ success: true, data: { setupCompleted, bootstrapConfigured,
  bootstrapExpiresAt } }`. Before the first admin exists, expect `setupCompleted: false` and
  `bootstrapConfigured: true` when the hash is set and not expired.

If `/ready` fails, fix the D1 binding before continuing. If `bootstrapConfigured` is `false`,
re-check `KINOVA_BOOTSTRAP_TOKEN_HASH` and `KINOVA_BOOTSTRAP_EXPIRES_AT`.

## 8. Create the first administrator

Call the bootstrap endpoint once, with the plaintext token:

```bash
curl -sS -X POST <worker-url>/api/v1/setup/bootstrap \
  -H 'content-type: application/json' \
  -d '{
    "token": "'"$KINOVA_BOOTSTRAP_TOKEN"'",
    "name": "Family Owner",
    "email": "owner@example.com",
    "password": "<at least 12 characters>",
    "deviceLabel": "Owner laptop"
  }'
```

Expected `201` payload: `user`, `member` (role `owner`), `admin`, and `session` with
`accessToken`, `refreshToken`, and expiries. The bootstrap creates the owner, the admin
account, and a session in one step.

Behavior to expect on mistakes:

- `409 setup_completed` — an admin already exists; setup cannot be repeated.
- `403 bootstrap_invalid` — the token does not hash to the configured value.
- `403 bootstrap_expired` — `KINOVA_BOOTSTRAP_EXPIRES_AT` has passed.
- `503 setup_unavailable` — no hash configured.
- `429 rate_limited` — more than 5 attempts in 15 minutes from the same IP.

After success, the token hash is recorded in `used_bootstrap_tokens`, and every later call
fails with `409`. Rotate or remove the environment values when you no longer need them.

### Finish the initial device and key setup

The bootstrap session is not bound to a device. For messaging and uploads, register one:

```bash
curl -sS -X POST <worker-url>/api/v1/devices/register \
  -H "authorization: Bearer $ACCESS_TOKEN" \
  -H 'content-type: application/json' \
  -d '{
    "device": {
      "name": "Owner laptop",
      "os": "linux",
      "model": "ThinkPad",
      "publicKey": "<base64 public key, 16-4096 chars>",
      "alg": "x25519"
    }
  }'
```

Then register the administrator public encryption key (private key stays on the client):

```bash
curl -sS -X POST <worker-url>/api/v1/admin/keys \
  -H "authorization: Bearer $ACCESS_TOKEN" \
  -H 'content-type: application/json' \
  -d '{ "publicKey": "<base64 public key>", "alg": "x25519" }'
```

Managed mode requires at least one active admin key before messages or attachments can be
sent, because managed envelopes must cover every active admin key version.

## 9. Post-deployment checks

```bash
curl -sS <worker-url>/api/v1/settings -H "authorization: Bearer $ACCESS_TOKEN"
curl -sS <worker-url>/api/v1/storage/providers -H "authorization: Bearer $ACCESS_TOKEN"
curl -sS <worker-url>/api/v1/storage/overview -H "authorization: Bearer $ACCESS_TOKEN"
curl -sS <worker-url>/api/v1/monitoring/summary -H "authorization: Bearer $ACCESS_TOKEN"
```

- Settings list should return the seeded catalog (`catalogVersion` equals the number of
  catalog entries) with `encryption.mode` set to `managed` by default.
- Providers list should show Google Drive and R2 with their real connectivity and
  capabilities (`sftp` and `s3` are reported as `unsupported`).
- Test the provider you intend to use:
  `POST /api/v1/storage/providers/sp-google-drive/test` or
  `POST /api/v1/storage/providers/sp-cloudflare-r2/test`.
- Monitoring summary should report `database.status: "ok"` and one member.

## 10. Limitations of this deployment path

- No automated scheduler: backups run only when `POST /api/v1/backups/run` is called, and
  there is no cron trigger in the Worker configuration.
- No custom domain, route, or DNS automation. Attach a route in Wrangler manually if needed,
  and then add that origin to `KINOVA_ALLOWED_ORIGINS`.
- No Cloudflare Access or WAF guidance here; the API is protected solely by bearer tokens,
  password hashing, rate limits, and the permission checks described in the
  [security architecture](../security/architecture.md).
- The React admin panel is not deployed by this guide and is still mock-driven; see
  [Backend architecture](../architecture/backend.md#10-admin-panel-connection-status).
- No rollback, deletion, or cleanup commands are provided or implemented. Deleting the D1
  database or R2 bucket is destructive and outside this runbook.
- Data restore from a backup is settings-only through the API; full D1 restore requires
  Cloudflare Time Travel.
- Attachment migration between providers is capped at 20 MiB through the Worker, and backup
  verification/restore at 25 MiB.
- The checked-in Worker configuration is a placeholder and must be edited before use; do not
  commit a real `database_id` if your policy keeps account identifiers private.