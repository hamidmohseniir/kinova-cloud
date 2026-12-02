# Installation Overview

> **Status: Phase 1 — a local setup installer exists; it is not published and not production-ready.** Real Cloudflare provisioning has not been exercised against a live account from this development environment. `npx kinova` does **not** work; there is no published npm package.

- [فارسی](../fa/installation-overview.md)

## What you can run today

The installer runs from a clone of this repository on a trusted machine. It serves a browser-based setup interface on loopback only.

```bash
git clone https://github.com/hamidmohseniir/kinova-cloud.git
cd kinova-cloud
nvm use
npm ci
npm run build
npm run kinova -- install
```

The interface opens at `http://127.0.0.1:4317` (use `--port <number>` to change it, `--no-open` to skip opening the browser). No Cloudflare credentials are required just to start it.

### Setup flow

1. **Environment checks.** Node.js, npm, the operating system, the manifest, the Worker source, and the built UI are checked locally.
2. **Cloudflare credentials.** You paste a scoped API Token. It stays in the local server's memory; it is never written to disk, browser storage, URLs, or logs.
3. **Validation.** The installer verifies the token, lists accessible accounts, and checks read permissions for Workers Scripts, D1, and R2.
4. **Administrator form.** Name, email, and password are validated in the browser. No administrator account is created in this phase; the values are not stored or provisioned.
5. **Plan review.** The installer shows exactly what it intends to create (`create`), update, reuse, skip, or block for the chosen environment.
6. **Explicit confirmation.** Deployment starts only after you type `DEPLOY`.
7. **Deployment and health checks.** It creates the environment's D1 database and private R2 bucket, deploys the `core-api` Worker through Wrangler with a generated config, then calls the real `/health` and `/ready` endpoints. A failed readiness check is reported as `degraded`, not as success.
8. **Result summary.** You see the Worker URL, the applied actions, health results, and a read-only update check.

The last deployment is recorded in `.kinova/state.json` with non-secret data only (environment, versions, account ID, resource actions, Worker URL, health results). `npm run kinova -- status` reads it.

## Command-line interface

```bash
npm run kinova -- --help
npm run kinova -- doctor
npm run kinova -- validate
npm run kinova -- plan [--env development|staging|production] [--json]
npm run kinova -- status [--json]
npm run kinova -- update-check
```

- Exit codes: `0` success, `1` failed check/operation, `2` invalid usage.
- Tokens are rejected as command-line arguments. For a live plan, export `KINOVA_CLOUDFLARE_API_TOKEN` in the shell.
- `plan` without a token works offline against an empty observed state; it does not contact Cloudflare.

## Security requirements

- Run on a **trusted machine**, not in a browser.
- Use a **scoped, revocable Cloudflare API Token**, never the Global API Key.
- Never write privileged credentials to the browser, the dashboard, or the Android client.
- Never store a full-account Cloudflare token in the application database.
- Keep secrets in the local deployment environment, covered by `.gitignore`.
- Show a **dry-run plan** and require **explicit confirmation** before changing resources.
- Make deployment actions **auditable** and **non-destructive by default**. The installer never deletes Cloudflare resources, including when it stops.

The local setup server enforces these in code: loopback binding, `Host`/`Origin` validation, an `HttpOnly` `SameSite=Strict` session cookie, a required CSRF header on writes, JSON-only requests with a 64 KB body limit, strict security headers, and secret redaction in errors.

## Prerequisites

- Node.js 24 LTS and npm 11+.
- Git.
- A POSIX-compatible shell (or Git Bash on Windows).
- For real Cloudflare operations: an account and a scoped API token.

## What is not implemented

- Published installer / `npx kinova`.
- Administrator account creation, authentication, and family membership.
- D1 migrations and schema; the manifest declares schema version `0`.
- Application secret creation beyond declared names.
- Custom domains, DNS, routes, and TLS.
- Deploying the React administration dashboard.
- Automatic cleanup of local credentials or Cloudflare resources.
- Rollback and recovery.
- Update execution: only the read-only check exists. See [updates-and-execution.md](updates-and-execution.md).

## Long-term published workflow (planned)

A future phase may publish the installer so an administrator can copy one documented Node.js command, run it in a terminal, and complete the same guided flow. When that exists and has been tested, this page and both README files will be updated in the same commit. For the implemented scope, see [deployment-engine.md](deployment-engine.md).
