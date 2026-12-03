# Architecture Overview

> Status: the deployment engine and installer UI (Phase 1) and the real backend/API (Phase 2) are implemented. What exists is documented in [backend architecture](architecture/backend.md), [security architecture](security/architecture.md), and the [API reference](api/README.md); this page is the planned platform overview. See [deployment-engine.md](deployment-engine.md) for exactly how deployment works, and [admin-runtime.md](admin-runtime.md) for how the admin panel resolves and validates the API of a specific installation.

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
├── installer/   # CLI, loopback setup server, React setup UI (Phase 1)
├── services/    # Backend APIs (Cloudflare Workers); health-only core API today
├── packages/    # Shared packages: manifest/planner, Cloudflare provider, update contracts
├── deploy/      # Deployment manifest consumed by the installer
├── apps/        # Reserved for the React administration dashboard (planned)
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
| Object / media     | Google Drive (private folder via the Worker); R2 kept as an optional future provider |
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
7. **Media API and storage policies.** Private files in the family's own Google Drive, reachable only through the Worker file API; files are never public or anonymously readable.
8. **Administrative API.** Privileged operations, kept separate from member-facing APIs.
9. **React administration dashboard.** The web control panel for setup and management.
10. **Quota monitoring and scheduled jobs.** Scheduled maintenance, quota accounting, and housekeeping.
11. **Database migration management.** Ordered, reviewable D1 migrations.
12. **Health checks, diagnostics, deployment history, recovery.** Observability and safe rollback.
13. **Native Android client.** Separate repository, consumed by ordinary family members.

### Implementation status

| Module | Phase 1 state |
| --- | --- |
| Bootstrap installer and deployment engine | Implemented for D1, one Worker, post-deploy secrets, migrations, and the Google Drive OAuth connection; not live-verified |
| Cloudflare account and resource validation | Implemented: token, account, permission diagnostics, inventory |
| Core API | Health/version endpoints plus the file API (upload, list, download, delete, quota) guarded by an administrator token |
| Authentication and private family membership | Not started |
| Invitation, link, and QR onboarding | Not started |
| Messaging API | Not started |
| Media API and storage policies | Storage foundation implemented: Google Drive provider, D1 metadata, quota thresholds; member authentication still pending |
| Administrative API | Not started |
| React administration dashboard | Not started; the Phase 1 React UI is a local setup interface, not the dashboard |
| Quota monitoring and scheduled jobs | Drive quota is reported by the file API; scheduled jobs not started |
| Database migration management | Ordered SQL migrations are applied by the installer after deployment and tracked in `kinova_migrations` |
| Health checks, diagnostics, deployment history, recovery | Health checks and last-deployment state implemented; recovery not started |
| Native Android client | Not started (separate repository) |

The setup interface is not the administration dashboard. The setup UI runs locally, holds the Cloudflare token in local server memory, and disappears when the installer stops. The future dashboard is a deployed application that talks to the backend API and never receives privileged Cloudflare credentials.

## Deployment topology

```text
Administrator machine                         Cloudflare account (family-owned)
┌──────────────────────────────┐               ┌───────────────────────────────┐
│ Installer CLI (Node.js)      │ ── deploy ──▶ │ Workers (backend APIs)        │
│ Loopback setup server        │               │ D1 (relational data)          │
│  • browser setup UI          │               │ Google Drive (family files)   │
│  • credential input          │               └───────────────────────────────┘
│  • validation                │
│  • plan / explicit confirm   │               Admin dashboard deployed later
└──────────────────────────────┘               Family members via future client
        ▲
        │ loopback only (127.0.0.1)
   Administrator browser
```

- The installer runs on a **trusted machine**, never in the browser. The browser only reaches a loopback setup server.
- Privileged Cloudflare credentials stay in the installer process and are **never** shipped to the dashboard or the Android client.
- The setup server binds to loopback, validates `Host`/`Origin`, uses an `HttpOnly` session cookie, requires a CSRF header on writes, limits body size, and keeps the token in memory only.
- The future dashboard talks to the backend API, not directly to Cloudflare's privileged APIs.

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
- npm-workspaces toolchain with strict TypeScript, Zod, Vitest, and Vite.
- Typed deployment manifest, runtime validation, and a deterministic planner.
- Cloudflare provider foundation: token verification, account discovery, permission diagnostics, inventory, plan/apply separation, D1 creation, Worker secret upload, post-deploy migrations, and Wrangler deployment via Node without a shell.
- Google Drive file storage: shared provider package, Worker file API with D1 metadata and quota, and an installer OAuth step that keeps tokens server-side and uploads them as Worker secrets.
- Loopback graphical setup server and React setup interface.
- Minimal `core-api` Worker with `/health`, `/ready`, and `/version`.
- Read-only GitHub Releases update checker and version/compatibility contracts.
- A zero-dependency documentation check (`npm run check`) and CI that runs it plus type-checking, tests, and the build.

Real Cloudflare provisioning and Worker deployment have not been executed against a live account from this development environment. Everything else in this document is a plan. See the [development roadmap](development-roadmap.md) for sequencing and [deployment-engine.md](deployment-engine.md) for the implemented scope.
