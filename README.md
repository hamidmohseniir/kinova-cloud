# Kinova — Private Family Platform

> A secure, self-hosted family platform with a Cloudflare deployment engine, a React administration dashboard, and a modular backend.

[![Status](https://img.shields.io/badge/status-early%20foundation-orange.svg)](#project-status)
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

> **Status: early foundation / active development.**
>
> This repository currently contains project scaffolding, documentation, and repository configuration only. The backend, deployment engine, administration dashboard, messaging, media, and encryption features described below are **planned** and **not yet implemented**. See [Current vs. planned capabilities](#current-vs-planned-capabilities) for the exact breakdown.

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
├── deploy/      # Installation and provisioning tooling (Node.js/TypeScript)
├── services/    # Backend APIs (Cloudflare Workers)
├── apps/        # React administration dashboard (Vite + TypeScript)
├── packages/    # Shared TypeScript packages (types, clients, config)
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
| Object / media       | Cloudflare R2 (private buckets)                       |
| Provisioning         | Wrangler and supported Cloudflare APIs               |
| API contracts        | OpenAPI                                               |
| Quality              | Automated tests, validation, continuous integration  |
| Native client        | Kotlin / native Android (separate future repository) |

For a detailed design discussion, read [docs/en/architecture-overview.md](docs/en/architecture-overview.md).

> **Note on topology.** The design does **not** assume that every logical service requires its own Worker. Logical modules may share a Worker at first and be separated later when security boundaries, operational complexity, or cost justify it.

## Planned Cloudflare deployment model

Kinova is designed to run inside the family's **own** Cloudflare account:

- Cloudflare **Workers** host the backend APIs.
- Cloudflare **D1** stores structured relational data.
- Cloudflare **R2** stores private media and objects in non-public buckets.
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

For working with this repository **today** (documentation and tooling only):

- **Node.js 24 LTS** (see `.nvmrc`) and npm 11+.
- **Git**.
- A POSIX-compatible shell (Linux, macOS, or Git Bash on Windows).

For the **planned** deployment workflow, the future administrator will additionally need:

- A Cloudflare account.
- A scoped, revocable Cloudflare **API Token** (not the Global API Key).

None of the Cloudflare prerequisites are required to build or validate this repository's current contents.

## Installation

### Current state — no installer yet

The Kinova installer does **not exist yet**. This phase establishes the repository only.

The intended long-term workflow is:

1. Open the Kinova GitHub repository.
2. Copy the documented Node.js installation command.
3. Open a terminal on your computer.
4. Run the command.
5. The installer checks prerequisites.
6. You open the setup interface.
7. You configure Cloudflare credentials securely.
8. The installer validates the credentials and required permissions.
9. The installer presents the planned resource changes.
10. You confirm deployment.
11. The installer provisions resources, deploys the backend and dashboard, and verifies the deployment.
12. You receive the management-panel URL and setup status.

> **Planned — not yet available.** The final installation command is **not implemented or published** in this phase. Earlier phases must not imply that `npx kinova` (or any similar command) works today. When a tested installer exists in a later phase, this section will be updated in the same commit.

For the full intended workflow, see [docs/en/installation-overview.md](docs/en/installation-overview.md).

## Configuration and secret handling

- **Never commit secrets, API tokens, or credentials.** See `.gitignore` and [SECURITY.md](SECURITY.md).
- `.env.example` contains **placeholder variable names only**, with no usable values.
- Prefer **scoped, revocable Cloudflare API Tokens** over the Global API Key.
- Never expose privileged Cloudflare credentials to browser-side code or the Android client.
- Do not store a full-account Cloudflare token in the application database.
- Keep deployment credentials in a trusted deployment environment.

These are non-negotiable project principles; see the security section of [docs/en/architecture-overview.md](docs/en/architecture-overview.md).

## Local development

This repository currently has **no application code**, so there is no dev server to start. What you *can* do today:

```bash
# 1. Clone the repository
git clone https://github.com/hamidmohseniir/kinova-cloud.git
cd kinova-cloud

# 2. Use the supported Node.js version
nvm use            # requires nvm; reads .nvmrc

# 3. Run the repository checks (documentation and structure validation)
npm run check
```

`npm run check` performs genuine checks that work at this stage: it verifies required files exist and that relative Markdown links resolve. It does not build or deploy anything.

## Testing and validation

The only automation available in this phase is documentation/structure validation:

```bash
npm run check        # alias of npm run check:docs
npm run check:docs   # verify required files + relative Markdown links
```

The GitHub Actions workflow [`.github/workflows/validate.yml`](.github/workflows/validate.yml) runs the same check on pushes and pull requests. It will be expanded as real code is introduced.

## Security warnings and reporting

> **Do not deploy this project to production yet.** The security-critical features (authentication, encrypted messaging, media access policies, audit logging) are not implemented.

To report a vulnerability, follow [SECURITY.md](SECURITY.md). Please **do not** open a public issue for security problems.

## Current vs. planned capabilities

| Capability                                   | Status                |
| -------------------------------------------- | --------------------- |
| Project scaffolding and bilingual docs       | **Implemented**       |
| Repository validation (`npm run check`)      | **Implemented**       |
| CI workflow for structure/doc validation     | **Implemented**       |
| Bootstrap installer / deployment engine      | Planned               |
| Cloudflare credential and resource validation| Planned               |
| Core API (Workers)                           | Planned               |
| Authentication and family membership         | Planned               |
| Invitation / link / QR onboarding            | Planned               |
| Messaging API                                | Planned               |
| Media API and storage policies               | Planned               |
| Administrative API                           | Planned               |
| React administration dashboard               | Planned               |
| Quota monitoring and scheduled jobs          | Planned               |
| Database migration management                | Planned               |
| Health checks, diagnostics, deployment history| Planned              |
| End-to-end encrypted private messaging       | Planned (design first)|
| Native Android client (separate repository)  | Planned, separate repo|

**Not implemented in this phase:** backend, messaging, E2E encryption, deployment engine, and Android client.

## Roadmap

Kinova is built in phases. See the full, maintained plan in [docs/en/development-roadmap.md](docs/en/development-roadmap.md) (and [docs/fa/development-roadmap.md](docs/fa/development-roadmap.md)).

High-level phases:

1. **Phase 0 — Foundation (this phase):** repository, documentation, structure, CI.
2. **Phase 1 — Deployment engine:** installer skeleton, credential validation, dry-run planning.
3. **Phase 2 — Core API and auth:** Workers, D1 schema, membership, invitations.
4. **Phase 3 — Dashboard:** React admin UI for setup and management.
5. **Phase 4 — Messaging and media:** private messaging design, R2 media policies.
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
