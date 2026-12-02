# Development Roadmap

> This roadmap is maintained across phases. Each phase builds on the existing repository; none restarts the project. Status values: **Done**, **In progress**, **Planned**.

- [فارسی](../fa/development-roadmap.md)

## Phase 0 — Foundation

**Status: Done**

- Repository, license, and community files.
- Bilingual English/Persian documentation.
- Monorepo structure with folder-level READMEs.
- Zero-dependency validation script and CI workflow.

## Phase 1 — Deployment engine and installer

**Status: In progress**

Done:

- npm-workspaces toolchain: Node 24 LTS, strict TypeScript, Zod, Vitest, React + Vite.
- Typed deployment manifest for development, staging, and production, validated at runtime (duplicate/missing IDs, unknown dependencies, cycles, invalid bindings, incompatible versions, unsafe operations).
- Deterministic planner with `create`/`update`/`reuse`/`skip`/`blocked`, destructive-action confirmation, machine-readable and human-readable output.
- Cloudflare provider foundation: token verification, account discovery, permission diagnostics, inventory, plan/apply separation, secret redaction.
- D1 creation and Wrangler Worker deployment, executed through Node without a shell, followed by Worker secret upload and ordered D1 migrations.
- Loopback graphical setup installer: local server hardened with origin checks, session cookie, CSRF, body limits, security headers; React UI with real progress, plan review, explicit confirmation, health results, and actionable errors.
- Google Drive storage step: real OAuth 2.0 with PKCE, server-side token handling, quota display, reconnect/disconnect, and bilingual guidance for creating the Google client.
- Real CLI commands (`doctor`, `validate`, `plan`, `status`, `update-check`, `install`) with real exit codes.
- Minimal deployable `core-api` Worker with `/health`, `/ready`, and `/version`.
- Read-only GitHub Releases update checker, version/compatibility contracts, and a documented secure update-execution design (not implemented).
- Tests for every behavior above using fake Cloudflare responses; CI runs docs, types, tests, and build.

Remaining:

- Verify provisioning and deployment against a real, disposable Cloudflare account.
- Verify Google OAuth and file operations live with the owner's own Google account.
- Provision administrator accounts; keep authentication out of scope until Phase 2.
- Implement local credential cleanup and deployment diagnostics/recovery surfaces.
- Publish the installer (not done; `npx kinova-cloud` must not be claimed).

Deliverable: a safe, tested local installation path from a terminal command to a running `core-api` health Worker in the family's account.

## Phase 2 — Core API and authentication

**Status: In progress** — storage foundation only; authentication and membership are not started.

- Google Drive storage provider behind a `StorageProvider` interface, used by a Worker file API (upload, list, download, delete, quota) with D1 metadata.
- Installer OAuth connection with a temporary administrator token guarding the file API until member authentication exists.
- Business endpoints on Cloudflare Workers (beyond health/version/file storage).
- D1 schema and migration tooling (ordered migrations are applied by the installer; membership schema pending).
- Family membership, roles (administrator vs. member).
- Scoped, expiring, revocable invitations (link-based first).
- OpenAPI contract for the core endpoints.

## Phase 3 — React administration dashboard

**Status: Planned**

- Vite + React + TypeScript app, separate from the local setup UI.
- Setup flow that consumes the installer's validated state.
- Membership and invitation management.
- Deployment history and health surfaces.
- No privileged Cloudflare credentials in the browser.

## Phase 4 — Messaging and media

**Status: Planned**

- End-to-end encryption **design first**, then implementation, before private messaging is enabled.
- Messaging API behind the encryption design.
- Private media stored in the family's Google Drive and served through the Worker (R2 remains an optional provider).
- QR-based device onboarding built on scoped invitation tokens.

## Phase 5 — Operations

**Status: Planned**

- Quota monitoring and scheduled jobs.
- Health checks, diagnostics, deployment history, recovery.
- Update executor with a trusted local execution path.
- Expanded tests and CI coverage.

## Phase 6 — Native Android client

**Status: Planned — separate repository**

- Kotlin / native Android client for ordinary family members.
- Consumes the documented backend API and client version contract.
- Never holds privileged Cloudflare credentials.

## Guiding rules for every phase

- Document capabilities honestly: mark what is implemented vs. planned.
- Add tests with each functional capability.
- Update both language guides and this roadmap in the same commit.
- Keep deployment auditable and non-destructive.
