# Deployment Engine and Installer

> **Status: Phase 1 — implemented in this checkout, not production-ready.**
>
> The installer, manifest validation, deterministic planner, Cloudflare provider, minimal `core-api` Worker, and the publication-ready `kinova-cloud` npm package exist and are covered by automated tests that use fake Cloudflare responses. They have **not** been executed against a real Cloudflare account from this development environment. The npm package is **not published**, so plain `npx kinova-cloud` does not resolve from the public registry yet. Do not use this on a real family deployment yet.

- [فارسی](../fa/deployment-engine.md)

## What works today

| Capability | State |
| --- | --- |
| npm workspaces with strict TypeScript, Zod, Vitest, Vite | Implemented |
| Typed deployment manifest with three environments | Implemented |
| Deterministic planner (`create`/`update`/`reuse`/`skip`/`provided`/`blocked`) | Implemented |
| Cloudflare token validation, account discovery, read inventory | Implemented (real API calls; not exercised against a live account here) |
| D1 database creation | Implemented code path; **not** run against a live account |
| R2 bucket creation | Implemented code path; with Google Drive selected, buckets are reported as `provided` instead of being created |
| Worker deployment through Wrangler | Implemented code path; **not** run against a live account |
| Post-deploy Worker secrets and ordered D1 migrations | Implemented code path; **not** run against a live account |
| Loopback graphical setup flow with explicit confirmation | Implemented and exercised locally |
| Publishable `kinova-cloud` npm package with bundled CLI and setup UI | Implemented; not published |
| Minimal `core-api` Worker (`/health`, `/ready`, `/version`) and file API | Implemented and unit-tested |
| Read-only GitHub Releases update check | Implemented and unit-tested |
| Automatic update executor | **Not implemented** — see [updates-and-execution](updates-and-execution.md) |
| Administrator account, authentication, family membership | **Not implemented** |
| Dashboard deployment, messaging, media APIs, E2E encryption | **Not implemented** |
| Cleanup of local credentials or Cloudflare resources | **Not implemented** (deferred to a later phase) |

## Requirements

- Node.js 24 LTS and npm 11+ (see `.nvmrc`).
- Git and a POSIX-compatible shell (Git Bash on Windows is fine).
- For real Cloudflare operations only: a Cloudflare account and a **scoped, revocable API Token**. Do not use the Global API Key.

## Build and test

From the repository root:

```bash
npm ci
npm run check        # required files and relative Markdown links
npm run typecheck    # tsc -b across all workspace packages
npm test             # Vitest suite
npm run build        # compiles, type-checks, builds the UI, and bundles the CLI
npm run pack:check   # npm pack --dry-run; inspect the publishable file list
```

The tests never call Cloudflare. They inject fake fetch implementations, fake provisioning, and fake process runners, so they run offline.

## Graphical installer

```bash
npx kinova-cloud install            # after the maintainer publishes the package
npm run build && npm run kinova -- install   # from a checkout
```

The tarball fallback (`npx --yes --package ./kinova-cloud-0.1.0.tgz kinova install`) is covered in [installation-overview](installation-overview.md).

Defaults:

- Listens on `http://127.0.0.1:4317` only.
- Opens the browser automatically; pass `--no-open` to skip that.
- Pass `--port <number>` to choose another loopback port.
- Refuses to start when another Kinova installer already answers on the same port.

The flow is: environment checks → Cloudflare token entry and validation → administrator form → deployment plan review → confirmation → deployment and health checks → result summary. Progress and results come from the real local API; the UI does not simulate success. If the API reports a failure, the UI shows that failure.

### Local setup API security model

The setup server is intentionally narrow:

- Binds to `127.0.0.1`; it does not accept remote connections.
- Rejects any request whose `Host` header is not a loopback host, and rejects every `POST` whose `Origin` is missing or does not match the loopback server.
- Creates an in-memory session with an `HttpOnly`, `SameSite=Strict` cookie.
- Requires the `x-kinova-csrf` header on every `POST`.
- Accepts JSON requests only, with a 64 KB body limit.
- Keeps the Cloudflare token in server memory only. It is never written to disk, returned to the browser, embedded in URLs, logged, or stored in browser storage.
- Sends strict security headers, including a Content Security Policy.
- The administrator form is validated locally and sent only as part of the deploy request; the backend explicitly reports `administratorProvisioning: "not-implemented"` and does not store the values.

API routes are loopback-only and versioned by behavior, not by URL:

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/api/session` | Create/read the setup session and CSRF token |
| GET | `/api/environment` | Local prerequisite checks |
| POST | `/api/cloudflare/validate` | Verify token and inspect permissions |
| POST | `/api/plan` | Produce a plan for an environment |
| POST | `/api/deploy` | Apply a plan after `confirmation: "DEPLOY"` |
| GET | `/api/deployment` | Last recorded deployment for this checkout |
| GET | `/api/update-check` | Read-only GitHub Releases check |

## Command-line interface

After the package is published:

```bash
npx kinova-cloud --help
npx kinova-cloud --version
npx kinova-cloud doctor
npx kinova-cloud validate
npx kinova-cloud plan [--env development|staging|production] [--json]
npx kinova-cloud status [--json]
npx kinova-cloud update-check
```

From a checkout, replace `npx kinova-cloud` with `npm run kinova --`.

- Exit codes: `0` success, `1` failed check or operation, `2` invalid usage (unknown command or option, missing flag value, unexpected extra argument).
- `--version`/`-v` prints the package version, even when combined with a command.
- Tokens are rejected as command-line arguments; `--token` exits with code `2` before doing anything. For a live plan, export `KINOVA_CLOUDFLARE_API_TOKEN` in the shell instead.
- If the token can access several Cloudflare accounts, export `KINOVA_CLOUDFLARE_ACCOUNT_ID`.
- Without a token, `plan` uses an empty observed state and reports what would be created.

`doctor` checks Node.js, npm, the operating system, the manifest, the Worker source, and whether the setup UI is built. `status` reads `.kinova/state.json`, written after a deployment under the directory the CLI was started in (the current working directory), not the package install directory; it contains no secrets.

## Deployment manifest

`deploy/manifest.json` is the single source of truth and is validated at runtime with Zod:

- `product` version and the installer compatibility range.
- `environments`: `development`, `staging`, `production`.
- Components: workers (entry, compatibility date, bindings, health paths), databases (D1 name, migrations directory, schema version), buckets (R2 name, access mode), secret names, and the per-environment `disabled` list.
- Bindings reference component IDs; unknown IDs, duplicate IDs, dependency cycles, invalid binding targets, and incompatible versions are rejected.
- Secrets are declared by name only. Secret values are never part of the manifest.

Validation reports issues with `path`, `code`, `severity`, and `message`.

## Planner behavior

- Order is deterministic: databases → buckets → workers, then by ID.
- Observed state comes either from an empty snapshot (no token) or from a live Cloudflare inventory (with a token).
- Existing resources are `reuse`d; missing resources are `create`d; existing Workers with a newer manifest version are `update`d.
- A downgrade is marked destructive and requires explicit confirmation.
- Blocked actions make the whole plan non-applicable. For example, a public bucket policy is blocked because Kinova requires private media buckets.
- Actions that are not implemented are labelled and never executed silently.

The current development plan is two `create` actions (`kinova-core-dev` D1 and the `core-api` Worker) plus one `provided` action for `media`, followed by the post-deploy phase: upload the Worker secrets and apply the environment's migrations. Buckets are R2 resources, so when the storage provider is Google Drive the planner reports them as `provided` and never provisions them. Selecting R2 sets the bucket actions back to `create`/`reuse`.

## Cloudflare scope boundary

Implemented calls:

- Token verification and permission diagnostics for Workers Scripts, D1, and R2 (read checks).
- Account listing and discovery.
- D1 database listing and creation.
- R2 bucket listing and creation (the provider is implemented, but the shipped manifest disables buckets).
- Worker listing, and deployment through the Wrangler CLI executed with Node (no shell), using a generated `.kinova/wrangler.<env>.json` config. The token reaches Wrangler through the child-process environment only.
- Worker secret upload through the Cloudflare API after the Worker exists, and ordered D1 migrations through the D1 HTTP query API, tracked in `kinova_migrations`.

Not implemented, and therefore out of scope for this phase:

- Administrator accounts, authentication, family membership, invitations, messaging, and E2E encryption.
- Secret rotation after the initial upload.
- Custom domains, routes, DNS, and TLS.
- R2 access policies beyond private-bucket creation.
- Deploying the React administration dashboard.
- Rollback, deletion, and cleanup of Cloudflare resources.

The installer never deletes deployed resources. Stopping the setup server removes nothing in Cloudflare.

## Security rules that apply to this engine

- Never commit real tokens, passwords, private keys, or other secrets.
- Never send privileged Cloudflare credentials to browser code or the future Android client.
- Redact secrets from logs and error messages; error text is passed through a redactor before it is shown or persisted.
- Prefer a scoped API Token. The Global API Key is not supported.
- No unauthenticated endpoint can execute a deployment: the setup API needs a session, a matching origin, and a CSRF token, and deploy requires the literal `DEPLOY` confirmation.
- Never report simulated deployment or health results as real. The UI surfaces the actual status, including `degraded` when health checks fail.

## Related documents

- [Installation overview](installation-overview.md)
- [Updates and execution](updates-and-execution.md)
- [Architecture overview](architecture-overview.md)
- [Security policy](../../SECURITY.md)
