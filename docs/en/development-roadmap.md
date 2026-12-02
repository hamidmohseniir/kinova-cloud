# Development Roadmap

> This roadmap is maintained across phases. Each phase builds on the existing repository; none restarts the project. Status values: **Done**, **In progress**, **Planned**.

- [فارسی](../fa/development-roadmap.md)

## Phase 0 — Foundation (current)

**Status: Done (repository) / In progress (project)**

- Repository, license, and community files.
- Bilingual English/Persian documentation.
- Monorepo structure with folder-level READMEs.
- Zero-dependency validation script and CI workflow.

Deliverable: a clean, documented, extensible repository that later phases extend.

## Phase 1 — Deployment engine and installer skeleton

**Status: Planned**

- Node.js/TypeScript installer that checks prerequisites.
- Credential capture that keeps secrets out of the browser and the repository.
- Cloudflare token scope validation and account/resource inspection.
- A **dry-run plan** describing intended resource changes.
- Explicit confirmation before any provisioning.
- No destructive actions by default.

## Phase 2 — Core API and authentication

**Status: Planned**

- Cloudflare Workers project for the core API.
- D1 schema and migration tooling.
- Family membership, roles (administrator vs. member).
- Scoped, expiring, revocable invitations (link-based first).
- OpenAPI contract for the core endpoints.

## Phase 3 — React administration dashboard

**Status: Planned**

- Vite + React + TypeScript app.
- Setup flow that consumes the installer's validated state.
- Membership and invitation management.
- Deployment history and health surfaces.
- No privileged Cloudflare credentials in the browser.

## Phase 4 — Messaging and media

**Status: Planned**

- End-to-end encryption **design first**, then implementation, before private messaging is enabled.
- Messaging API behind the encryption design.
- Private R2 media with explicit access policies.
- QR-based device onboarding built on scoped invitation tokens.

## Phase 5 — Operations

**Status: Planned**

- Quota monitoring and scheduled jobs.
- Health checks, diagnostics, deployment history, recovery.
- Expanded tests and CI coverage.

## Phase 6 — Native Android client

**Status: Planned — separate repository**

- Kotlin / native Android client for ordinary family members.
- Consumes the documented backend API.
- Never holds privileged Cloudflare credentials.

## Guiding rules for every phase

- Document capabilities honestly: mark what is implemented vs. planned.
- Add tests with each functional capability.
- Update both language guides and this roadmap in the same commit.
- Keep deployment auditable and non-destructive.
