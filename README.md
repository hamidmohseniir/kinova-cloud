# Kinova — Private Family Platform

> A secure, self-hosted family platform with a Cloudflare deployment engine, a React administration dashboard, and a modular backend.

[![Status](https://img.shields.io/badge/status-phase%201%20foundation-orange.svg)](#project-status)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

- [English](README.md) | [فارسی](README.fa.md)

---

## Table of contents

1. [Project name and purpose](#project-name-and-purpose)
2. [Project status](#project-status)
3. [Problems Kinova aims to solve](#problems-kinova-aims-to-solve)
4. [High-level architecture](#high-level-architecture)
5. [Planned Cloudflare deployment model](#planned-cloudflare-deployment-model)
6. [Planned React administration dashboard](#planned-react-administration-dashboard)
7. [Family-member onboarding](#family-member-onboarding)
8. [Management platform vs. native Android client](#management-platform-vs-native-android-client)
9. [Prerequisites](#prerequisites)
10. [Installation](#installation)
11. [Configuration and secret handling](#configuration-and-secret-handling)
12. [Local development](#local-development)
13. [Testing and validation](#testing-and-validation)
14. [Security warnings and reporting](#security-warnings-and-reporting)
15. [Current vs. planned capabilities](#current-vs-planned-capabilities)
16. [Roadmap](#roadmap)
17. [Reporting bugs and contributing](#reporting-bugs-and-contributing)
18. [License and project status](#license-and-project-status)

---

## Project name and purpose

**Kinova** is a private, self-hosted platform for families who want to keep their shared digital life in their own hands. Instead of depending on a large third-party service, a family can deploy Kinova to their own Cloudflare account, keep control of the data, and manage membership on their own terms.

Kinova is made of two cooperating parts:

- **This repository (`kinova-cloud`)** — the management platform: the deployment engine, the backend services, the Cloudflare infrastructure tooling, and the React administration dashboard.
- **A future separate repository** — the native Android client used by ordinary family members.

The long-term goal is a platform that a non-expert administrator can install with a documented command, connect to their own Cloudflare account, and run safely.

## Project status

> **Status: Phase 2 — backend and API.**
>
> Phase 0 (repository, bilingual documentation, validation, CI) and Phase 1 (workspaces, typed manifest and planner, Cloudflare provider foundation, loopback graphical installer, `core-api` health Worker, update checker, publishable CLI) are complete. Phase 2 adds the real backend in `services/core-api`: D1 schema and versioned migrations, administrator bootstrap, sessions and re-auth, family members and invitations, device registration and revocation, conversations and encrypted messaging with per-device and administrator key envelopes, Managed vs. E2EE separation, audited administrator access, attachments and storage providers, settings, backups, monitoring, audit hash chain, integration/security tests, a typed admin API client, an OpenAPI 3.1 document, and bilingual backend documentation. See [backend architecture](docs/en/architecture/backend.md) and the [API reference](docs/en/api/README.md).
>
> The `kinova-cloud` npm package is **publication-ready but not published**, and no real Cloudflare deployment or resource creation has been performed from this development environment. The React admin pages still run on mock data (the typed API client with mock/real separation exists but is not yet wired into pages), the Android client is a separate repository, and the update executor, backup scheduler, and client-side crypto modules remain out of scope. See [Current vs. planned capabilities](#current-vs-planned-capabilities) for the exact breakdown.

Nothing in this repository should be treated as production-ready.

## Problems Kinova aims to solve

- **Data ownership.** Families increasingly share photos, messages, and calendars through services that collect and monetize their data. Kinova is designed to run in the family's own cloud account.
- **Complex self-hosting.** Most self-hosted tools assume deep infrastructure knowledge. Kinova aims to make deployment a guided, validated process.
- **Onboarding friction.** Adding a family member to a private service is often confusing. Kinova is designed around simple, scoped invitations and QR-based onboarding.
- **Dangerous credential handling.** Deployment tooling often asks for broad, long-lived cloud credentials. Kinova is designed around least-privilege, revocable tokens and careful secret handling.
- **Privacy of private conversations.** Private messaging should be private by design, not by administrator promise.

## High-level architecture

Kinova is organized as a monorepo with clear separation between deployment tooling, backend services, shared packages, and the administration interface:

```text
kinova-cloud/
├── installer/   # Bootstrap installer: CLI, loopback setup server, React setup UI
├── services/    # Backend APIs (Cloudflare Workers); currently a health-only core API
├── packages/    # Shared packages: manifest/planner, Cloudflare provider, update contracts
├── deploy/      # Deployment manifest consumed by the installer
├── apps/        # Reserved for the React administration dashboard (planned)
├── scripts/     # Repository maintenance and validation scripts
├── docs/        # Bilingual project documentation (en/, fa/)
└── .github/     # Issue templates, PR template, CI workflows
```

The intended technology stack:

| Layer                | Intended technology                                   |
| -------------------- | ----------------------------------------------------- |
| Deployment tooling   | Node.js, TypeScript                                   |
| Administration UI    | React, TypeScript, Vite                               |
| Backend APIs         | Cloudflare Workers                                    |
| Relational data      | Cloudflare D1                                         |
| Object / media       | Google Drive (private folder via the Worker; R2 optional) |
| Provisioning         | Wrangler and supported Cloudflare APIs               |
| API contracts        | OpenAPI                                               |
| Quality              | Automated tests, validation, continuous integration  |
| Native client        | Kotlin / native Android (separate future repository) |

Phase 1 uses this stack for the toolchain, the React-based setup interface, and the `core-api` Worker. D1 creation, Worker secret upload, D1 migrations, Google Drive storage, and Wrangler deployment exist as code paths but have not been exercised against a live Cloudflare account from this development environment.

For a detailed design discussion, read [docs/en/architecture-overview.md](docs/en/architecture-overview.md) and [docs/en/deployment-engine.md](docs/en/deployment-engine.md).

> **Note on topology.** The design does **not** assume that every logical service requires its own Worker. Logical modules may share a Worker at first and be separated later when security boundaries, operational complexity, or cost justify it.

## Planned Cloudflare deployment model

Kinova is designed to run inside the family's **own** Cloudflare account:

- Cloudflare **Workers** host the backend APIs.
- Cloudflare **D1** stores structured relational data.
- **Google Drive** stores private family files in a dedicated folder; the Worker is the only client and files are never shared publicly. Cloudflare **R2** remains an optional provider; the media bucket is shown as `provided` while Google Drive is selected and is only provisioned when R2 is chosen.
- Cloudflare **Wrangler** and supported Cloudflare APIs drive provisioning and deployment.
- The administration dashboard is deployed as a static/edge application and talks only to the backend, never directly to privileged Cloudflare APIs.

Deployment is intended to be **auditable and non-destructive by default**: the engine should show planned resource changes and require explicit confirmation before provisioning or changing resources.

## Planned React administration dashboard

The administration dashboard is intended to let a family administrator:

- Validate and connect Cloudflare credentials.
- Review planned deployment changes before applying them.
- View deployment history, health checks, and diagnostics.
- Manage family membership and invitations.
- Review quotas and scheduled maintenance.

It is built with React, TypeScript, and Vite, and it must never receive privileged Cloudflare credentials; those stay in the deployment environment.

## Family-member onboarding

The intended onboarding model is based on **scoped, revocable invitations**:

- An administrator creates an invitation for a specific person or a limited number of uses.
- The invitation can be delivered as a **link** or a **QR code**.
- Invitation tokens are scoped, expire, and can be revoked.
- QR codes must never embed permanent administrator credentials — only short-lived, scoped invitation tokens.

Administrative permissions are deliberately separated from ordinary member permissions.

## Management platform vs. native Android client

- **This repository** covers the management platform: deployment engine, backend, and the administrator's web dashboard.
- **A separate, future repository** will contain the native Android client used by ordinary family members.

Android code, Gradle configuration, and mobile build tooling must **not** be added to this repository. Keeping the client separate isolates mobile release cycles from platform releases and keeps the public repository focused on server-side and administrative concerns.

## Prerequisites

For working with the current CLI and installer **today**:

- **Node.js 24 LTS** (see `.nvmrc`) and npm 11+.
- **Git**.
- A POSIX-compatible shell (Linux, macOS, or Git Bash on Windows).

For the **planned** deployment workflow, the future administrator will additionally need:

- A Cloudflare account.
- A scoped, revocable Cloudflare **API Token** (not the Global API Key).

None of the Cloudflare prerequisites are required to build or validate this repository's current contents.

## Installation

### npm package and `npx kinova-cloud install`

The repository now builds a publishable npm package named **`kinova-cloud`** with a `kinova` executable. The package is **publication-ready but not published**. Until an authorized maintainer publishes it, plain `npx kinova-cloud` cannot resolve from the public registry. The npm package was renamed from `kinova` to `kinova-cloud` because npm rejects `kinova` as too similar to the existing `konva` package.

After publication, the intended command is:

```bash
npx kinova-cloud install
```

This downloads the CLI, starts the graphical setup server on `http://127.0.0.1:4317`, and opens the default browser. Use `--port <number>` for another loopback port and `--no-open` to skip the browser. If the browser cannot be opened, the URL is printed for manual use. The server binds only to `127.0.0.1`, not `0.0.0.0`.

`npx kinova-cloud install` relies on npm selecting the package's single `kinova` executable. If your npm version does not do that automatically, the explicit equivalent is `npx --yes --package kinova-cloud kinova install`.

Before publication, test the identical package from a local tarball:

```bash
npm ci
npm run build
npm pack
npx --yes --package ./kinova-cloud-0.1.0.tgz kinova install
```

The CLI refuses to start a duplicate installer session on the same port, reports port conflicts clearly, and closes the loopback server when stopped with Ctrl+C. Deployment state is written to `.kinova/state.json` under the **current working directory**, not inside the installed package.

The graphical flow is: environment checks → Cloudflare token entry and validation → Google Drive connection → administrator form → deployment plan review → explicit confirmation → deployment and health checks → result summary. The Cloudflare token and Google OAuth tokens stay in the local server's memory; they are never sent to browser storage, URLs, or logs.

What a deployment does today, when a valid token is provided: it creates the environment's D1 database, deploys the `core-api` Worker through Wrangler with a generated config, uploads the Worker secrets (temporary administrator token and Google OAuth credentials), applies the ordered D1 migrations, and runs real health checks. It does **not** create administrator accounts, deploy the React administration dashboard, or implement authentication, messaging, or member-facing media APIs. Stopping the installer removes no Cloudflare resources.

> **Not verified against a live Cloudflare account.** The provider, provisioning, and Wrangler deployment paths are covered by tests with fake responses, but this repository's development environment has not executed them against a real account. Treat a live run as unverified until you have tested it yourself in a disposable account.

### From a source checkout

```bash
npm ci
npm run build
npm run kinova -- install
```

`npm run build` compiles the installer, builds the React setup UI, type-checks the workspace, and bundles `installer/dist/cli.js`. `npm run kinova -- ...` runs the same CLI from the checkout.

### Command-line interface

After publication:

```bash
npx kinova-cloud --help
npx kinova-cloud doctor
npx kinova-cloud validate
npx kinova-cloud plan [--env development|staging|production] [--json]
npx kinova-cloud status [--json]
npx kinova-cloud update-check
npx kinova-cloud --version
```

From a checkout, write `npm run kinova -- <command>` instead. Exit codes are `0` (success), `1` (failed check or operation), and `2` (invalid usage). Tokens are rejected as command-line arguments; for a live plan, export `KINOVA_CLOUDFLARE_API_TOKEN` in the shell. If the token can access more than one Cloudflare account, set `KINOVA_CLOUDFLARE_ACCOUNT_ID`.

The package metadata, bundled CLI, setup UI assets, deployment manifest, Worker source, and npm tarball checks are implemented. Publication itself is intentionally pending explicit maintainer approval, so `npx kinova-cloud` does not work from the public registry yet. The full intended workflow is documented in [docs/en/installation-overview.md](docs/en/installation-overview.md), and the current implementation's scope is documented in [docs/en/deployment-engine.md](docs/en/deployment-engine.md).

## Configuration and secret handling

- **Never commit secrets, API tokens, or credentials.** See `.gitignore` and [SECURITY.md](SECURITY.md).
- `.env.example` contains **placeholder variable names only**, with no usable values.
- Prefer **scoped, revocable Cloudflare API Tokens** over the Global API Key.
- Never expose privileged Cloudflare credentials to browser-side code or the Android client.
- Do not store a full-account Cloudflare token in the application database.
- Keep deployment credentials in a trusted deployment environment.
- The setup server binds only to loopback, validates `Host` and `Origin`, requires an `HttpOnly` session cookie plus a CSRF header for state-changing requests, and never returns the token to the browser.
- The token stays in installer process memory only. It is not written to npm configuration, shell history, deployment state, or logs.
- Deployment state in `.kinova/state.json` contains no secrets. Stopping the installer does not delete Cloudflare resources.

These are non-negotiable project principles; see the security section of [docs/en/architecture-overview.md](docs/en/architecture-overview.md).

## Local development

```bash
# 1. Clone the repository
git clone https://github.com/hamidmohseniir/kinova-cloud.git
cd kinova-cloud

# 2. Use the supported Node.js version
nvm use            # requires nvm; reads .nvmrc

# 3. Install workspace dependencies
npm ci

# 4. Validate documentation and structure
npm run check

# 5. Type-check, test, and build
npm run typecheck
npm test
npm run build

# 6. Start the local graphical installer (after building the UI)
npm run kinova -- install
```

The repository is a real npm-workspaces monorepo: `packages/manifest` (schema, validation, planner), `packages/cloudflare` (provider, provisioner, Wrangler deployer), `packages/update` (semver, compatibility, GitHub checker), `services/core-api` (health Worker), and `installer` (CLI, loopback server, React setup UI).

## Testing and validation

```bash
npm run check        # required files + relative Markdown links
npm run typecheck    # tsc -b across all workspace packages
npm test             # Vitest: manifest, planner, provider, update checker, server, CLI, UI logic
npm run build        # compile, type-check, build the UI, and bundle the CLI
npm run pack:check   # npm pack --dry-run; inspect the publishable file list
```

The GitHub Actions workflow [`.github/workflows/validate.yml`](.github/workflows/validate.yml) runs `npm ci`, the documentation check, type-checking, the test suite, the build, and the package dry-run on every push and pull request. Tests use fake Cloudflare responses and never require real credentials. A separate manual/release workflow prepares npm trusted publishing with GitHub OIDC; publishing remains an explicit maintainer action.

## Security warnings and reporting

> **Do not deploy this project to production yet.** The security-critical features (authentication, encrypted messaging, media access policies, audit logging) are not implemented.

To report a vulnerability, follow [SECURITY.md](SECURITY.md). Please **do not** open a public issue for security problems.

## Current vs. planned capabilities

| Capability                                   | Status                |
| -------------------------------------------- | --------------------- |
| Project scaffolding and bilingual docs       | **Implemented**       |
| Repository validation (`npm run check`)      | **Implemented**       |
| CI for docs, types, tests, build, and package dry-run | **Implemented** |
| npm workspaces and strict TypeScript toolchain| **Implemented**         |
| Publishable `kinova-cloud` npm package with `bin.kinova` | **Implemented, not published** |
| `npx kinova-cloud install` launcher: loopback server, browser open/fallback, duplicate-session and port-conflict handling | **Implemented, not published** |
| Typed manifest, validation, deterministic planner | **Implemented**  |
| Cloudflare provider: token/account/permissions/inventory, plan/apply separation | **Implemented, not live-verified** |
| D1 creation, Worker secret upload, D1 migrations, and Wrangler Worker deployment | **Implemented code path, not live-verified** |
| Loopback graphical setup installer           | **Implemented**       |
| `core-api` Worker (`/health`, `/ready`, `/version`) and file API | **Implemented** |
| Google Drive storage provider, OAuth installer step, quota display | **Implemented and unit-tested; live OAuth pending** |
| Read-only GitHub Releases update checker     | **Implemented**       |
| Core API (Workers)                           | **Implemented** (Phase 2): `/api/v1` groups for setup, auth, members, invitations, devices, conversations, messages, attachments, storage, settings, backups, monitoring, audit |
| Authentication and family membership         | **Implemented**: bootstrap, sessions with rotation, re-auth, rate limiting, roles, suspension |
| Invitation / link / QR onboarding            | **Implemented**: expiring, limited-use, revocable invitations with validate/redeem |
| Messaging API                                | **Implemented**: encrypted content, exact device coverage, per-message mode and key version, receipts, idempotency, server search intentionally unsupported |
| Media API and storage policies               | **Implemented**: Google Drive and R2 providers, honest unsupported SFTP/S3, checksums, migration (20 MiB Worker cap), archive/restore |
| Administrative API                           | **Implemented**: members, devices, storage providers, settings, backups, monitoring, audit |
| React administration dashboard               | Mock UI implemented; typed API client added; page integration pending |
| Quota monitoring and scheduled jobs          | Monitoring implemented from measured data; automatic backup scheduler **not** implemented |
| Database migration management                | **Implemented**: additive versioned migrations applied via Wrangler |
| Health checks, diagnostics, deployment history| Health checks and last-deployment state implemented; broader operations planned |
| End-to-end encrypted private messaging       | Server envelope model and Managed/E2EE separation implemented; client crypto modules live in the client repos |
| Update executor / one-click deployment       | Planned (contracts only) |
| Native Android client (separate repository)  | Planned, separate repo|

**Not implemented yet:** npm publication, a real Cloudflare deployment against a live account, admin panel page integration with real data, automatic backup scheduling, restore of non-settings scopes, streaming uploads above the Worker buffering limits, SFTP/S3 storage, email transport, realtime/push delivery, the update executor, and the Android client. Google Drive storage is implemented but its live OAuth flow still needs verification with your own Google account.

## Roadmap

Kinova is built in phases. See the full, maintained plan in [docs/en/development-roadmap.md](docs/en/development-roadmap.md) (and [docs/fa/development-roadmap.md](docs/fa/development-roadmap.md)).

High-level phases:

1. **Phase 0 — Foundation (done):** repository, documentation, structure, CI.
2. **Phase 1 — Deployment engine (done):** workspaces, manifest and planner, Cloudflare provider, loopback graphical installer, `core-api` health Worker, read-only update checker, and `kinova-cloud` npm packaging. npm publication and live-account verification remain.
3. **Phase 2 — Backend and API (done):** D1 schema and migrations, bootstrap, sessions, members, invitations, devices, messaging with key envelopes, Managed/E2EE separation, attachments and storage providers, settings, backups, monitoring, audit, tests, OpenAPI, bilingual docs. Admin page integration remains.
4. **Phase 3 — Dashboard:** wire the React admin UI to the real API (client library exists).
5. **Phase 4 — Clients and media streaming:** client-side crypto modules, large-file streaming, realtime/push delivery, and the separate Android repository.
6. **Phase 5 — Operations:** quotas, scheduled jobs, diagnostics, recovery.
7. **Phase 6 — Native Android client:** in its own repository.

Planned future modules (logical, may share a Worker initially):

1. Bootstrap installer and deployment engine.
2. Cloudflare account and resource validation.
3. Core API.
4. Authentication and private family membership.
5. Invitation, link, and QR-based device onboarding.
6. Messaging API.
7. Media API and storage policies.
8. Administrative API.
9. React administration dashboard.
10. Quota monitoring and scheduled jobs.
11. Database migration management.
12. Health checks, diagnostics, deployment history, and recovery.
13. Native Android client (separate repository).

## Reporting bugs and contributing

- **Bugs and feature requests:** open an issue using the templates in `.github/ISSUE_TEMPLATE/`.
- **Contributing:** read [CONTRIBUTING.md](CONTRIBUTING.md).
- **AI agents and automated contributors:** read [AI_DEVELOPMENT_GUIDE.md](AI_DEVELOPMENT_GUIDE.md).

## License and project status

- **License:** [MIT](LICENSE).
- **Status:** early foundation / active development. Not production-ready.

Both this English guide and the [Persian guide](README.fa.md) describe the same project, roadmap, security principles, and setup workflow. If they ever diverge, treat this English guide as canonical and fix the Persian guide in the same commit.
