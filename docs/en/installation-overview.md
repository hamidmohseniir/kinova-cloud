# Installation Overview

> **Status: Phase 1 — the `kinova-cloud` npm package is prepared and publication-ready, but it is not published.** Plain `npx kinova-cloud` cannot resolve from the public registry until an authorized maintainer publishes it. Real Cloudflare provisioning has not been exercised against a live account from this development environment.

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

The same package can be tested from a local tarball without publishing:

```bash
npm ci
npm run build
npm pack
npx --yes --package ./kinova-cloud-0.1.0.tgz kinova install
```

After a maintainer publishes the package, `npx kinova-cloud install` is the intended one-command entry point. It relies on npm selecting the package's single `kinova` executable; the explicit equivalent is `npx --yes --package kinova-cloud kinova install`. The CLI refuses a duplicate installer session on the same port, reports port conflicts, and closes the loopback server on Ctrl+C.

### Setup flow

1. **Environment checks.** Node.js, npm, the operating system, the manifest, the Worker source, and the built UI are checked locally.
2. **Cloudflare credentials.** You paste a scoped API Token. It stays in the local server's memory; it is never written to disk, browser storage, URLs, or logs.
3. **Validation.** The installer verifies the token, lists accessible accounts, and checks read permissions for Workers Scripts, D1, and R2.
4. **Google Drive storage.** Paste a Google OAuth client ID and secret created in the Google Cloud console, add the shown redirect URI, then sign in with the Google account that should own the files. Google Drive is the default storage. The refresh token stays in the local server's memory until deployment.
5. **Administrator form.** Name, email, and password are validated in the browser. No administrator account is created in this phase; the values are not stored or provisioned.
6. **Plan review.** The installer shows exactly what it intends to create (`create`), update, reuse, skip, or block for the chosen environment.
7. **Explicit confirmation.** Deployment starts only after you type `DEPLOY`.
8. **Deployment and health checks.** It creates the environment's D1 database, deploys the `core-api` Worker through Wrangler with a generated config, uploads the Worker secrets (temporary administrator token and Google OAuth credentials), applies the ordered D1 migrations, then calls the real `/health` and `/ready` endpoints. A failed readiness check is reported as `degraded`, not as success.
9. **Result summary.** You see the Worker URL, the applied actions and migrations, the temporary administrator token to copy, health results, and a read-only update check.

The last deployment is recorded in `.kinova/state.json` under the current working directory, with non-secret data only (environment, versions, account ID, resource actions, Worker URL, health results). `kinova status` reads it.

## Command-line interface

After publication:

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

- Exit codes: `0` success, `1` failed check/operation, `2` invalid usage.
- Tokens are rejected as command-line arguments. For a live plan, export `KINOVA_CLOUDFLARE_API_TOKEN` in the shell.
- If the token can access several Cloudflare accounts, export `KINOVA_CLOUDFLARE_ACCOUNT_ID`.
- `plan` without a token works offline against an empty observed state; it does not contact Cloudflare.

## Security requirements

- Run on a **trusted machine**, not in a browser.
- Use a **scoped, revocable Cloudflare API Token**, never the Global API Key.
- Never write privileged credentials to the browser, the dashboard, or the Android client.
- Never store a full-account Cloudflare token in the application database.
- Keep secrets in the local deployment environment, covered by `.gitignore`.
- Show a **dry-run plan** and require **explicit confirmation** before changing resources.
- Make deployment actions **auditable** and **non-destructive by default**. The installer never deletes Cloudflare resources, including when it stops.

The local setup server enforces these in code: loopback binding, loopback `Host` checks, `Origin` validation on writes, an `HttpOnly` `SameSite=Strict` session cookie, a required CSRF header on writes, JSON-only requests with a 64 KB body limit, strict security headers, and secret redaction in errors.

## Prerequisites

- Node.js 24 LTS and npm 11+.
- Git.
- A POSIX-compatible shell (or Git Bash on Windows).
- For real Cloudflare operations: an account and a scoped API token.

## What is not implemented

- npm publication of the prepared `kinova-cloud` package.
- Administrator account creation, authentication, and family membership.
- D1 migrations and schema; the manifest declares schema version `0`.
- Application secret creation beyond declared names.
- Custom domains, DNS, routes, and TLS.
- Deploying the React administration dashboard.
- Automatic cleanup of local credentials or Cloudflare resources.
- Rollback and recovery.
- Update execution: only the read-only check exists. See [updates-and-execution.md](updates-and-execution.md).

## Publishing workflow (prepared, not executed)

The root package is named `kinova-cloud`, exposes `bin.kinova`, bundles the private workspace code and setup UI into `installer/dist/cli.js`, and includes the manifest, Worker source, docs, and license in the npm tarball. `npm run pack:check` inspects the file list, and `prepack` rebuilds the artifacts.

A manual/release GitHub Actions workflow is prepared for npm trusted publishing through GitHub OIDC and provenance, so no long-lived npm token needs to be stored. Publishing is not automatic and has not been performed. Before publishing, a maintainer must configure the trusted publisher on npm and confirm ownership of the package name; the public registry (`registry.npmjs.org`) returned HTTP 404 for the previous `kinova` name during preparation, and the renamed `kinova-cloud` name must also be checked immediately before publishing. The workflow publishes with `registry.npmjs.org` explicitly, regardless of any local npm mirror. For the implemented scope, see [deployment-engine.md](deployment-engine.md).
