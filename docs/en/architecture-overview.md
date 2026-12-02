# Architecture Overview

> Status: design document for the **planned** Kinova platform. Nothing described here is implemented yet except the repository scaffolding and documentation checks.

- [فارسی](../fa/architecture-overview.md)

## Goals and constraints

Kinova must be:

- **Self-hosted** in the family's own Cloudflare account.
- **Safe by default** — least privilege, non-destructive operations, auditable actions.
- **Approachable** — a non-expert administrator can deploy it with a guided flow.
- **Extensible** — logical modules can grow independently without a monolithic rewrite.

## Repository layout

```text
kinova-cloud/
├── deploy/      # Installer, provisioning and deployment engine (Node.js/TypeScript)
├── services/    # Backend APIs (Cloudflare Workers)
├── apps/        # React administration dashboard (Vite + TypeScript)
├── packages/    # Shared TypeScript packages (types, API clients, config)
├── scripts/     # Repository maintenance and validation
├── docs/        # Bilingual documentation (en/, fa/)
└── .github/     # Templates and CI workflows
```

The Android client is **not** part of this repository; it will live in a separate repository.

## Intended technology stack

| Concern            | Choice                                             |
| ------------------ | -------------------------------------------------- |
| Deployment tooling | Node.js, TypeScript                                |
| Admin UI           | React, TypeScript, Vite                            |
| Backend runtime    | Cloudflare Workers                                 |
| Relational data    | Cloudflare D1                                      |
| Object / media     | Cloudflare R2 (private buckets)                    |
| Provisioning       | Wrangler + supported Cloudflare APIs               |
| API contracts      | OpenAPI                                            |
| Quality            | Tests, validation, CI                              |
| Native client      | Kotlin / native Android (separate repo, later)     |

## Logical modules

These are **logical** modules. They do not each require a separate Worker. Several may share a Worker initially and be split later when security boundaries, operational complexity, or cost justify it. Splitting is an optimization decision, not a starting assumption.

1. **Bootstrap installer and deployment engine.** Guides the administrator from a terminal command to a working deployment, including credential capture, validation, planning, and execution.
2. **Cloudflare account and resource validation.** Verifies the API token's scopes and the target account before any change is made.
3. **Core API.** The primary backend surface for membership, invitations, and shared data.
4. **Authentication and private family membership.** Identity, sessions, and role separation (administrator vs. member).
5. **Invitation, link, and QR-based device onboarding.** Scoped, expiring, revocable invitations delivered as links or QR codes.
6. **Messaging API.** Private messaging, gated behind a real end-to-end encryption design.
7. **Media API and storage policies.** Private R2 objects with explicit access policies.
8. **Administrative API.** Privileged operations, kept separate from member-facing APIs.
9. **React administration dashboard.** The web control panel for setup and management.
10. **Quota monitoring and scheduled jobs.** Scheduled maintenance, quota accounting, and housekeeping.
11. **Database migration management.** Ordered, reviewable D1 migrations.
12. **Health checks, diagnostics, deployment history, recovery.** Observability and safe rollback.
13. **Native Android client.** Separate repository, consumed by ordinary family members.

## Deployment topology

```text
Administrator machine                 Cloudflare account (family-owned)
┌─────────────────────┐               ┌───────────────────────────────┐
│ Installer (Node.js) │ ── deploy ──▶ │ Workers (backend APIs)        │
│  • credential input │               │ D1 (relational data)          │
│  • validation       │               │ R2 (private media/objects)    │
│  • plan / confirm   │               │ Admin dashboard (edge/static) │
└─────────────────────┘               └───────────────────────────────┘
        ▲                                          ▲
        │ manage                                   │ serve
   Administrator UI (browser)               Family members (future Android client)
```

- The installer runs on a **trusted machine**, never in the browser.
- Privileged Cloudflare credentials stay in the deployment environment; they are **never** shipped to the dashboard or the Android client.
- The dashboard talks to the backend API, not directly to Cloudflare's privileged APIs.

## Security architecture principles (non-negotiable)

- Never commit secrets or API tokens.
- Never expose privileged Cloudflare credentials to browser-side code or the Android client.
- Prefer least-privilege, revocable Cloudflare **API Tokens** over the Global API Key.
- Do not store a full-account Cloudflare token in the public application database.
- Keep deployment credentials in a trusted deployment environment.
- Use scoped, revocable invitation tokens for family-member onboarding.
- Do not put permanent administrator credentials into QR codes.
- Design real end-to-end encryption before enabling private production messaging.
- Do not introduce a hidden mechanism that lets administrators read supposedly end-to-end-encrypted private messages.
- Separate administrative permissions from ordinary member permissions.
- Make deployment operations auditable and avoid destructive actions by default.

## What exists today

- Repository structure and bilingual documentation.
- A zero-dependency validation script (`npm run check`) and a CI workflow that runs it.

Everything else in this document is a plan. See the [development roadmap](development-roadmap.md) for sequencing.
