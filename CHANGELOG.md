# Changelog

All notable changes to Kinova are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project intends to follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html) once it reaches its first release.

## [Unreleased]

### Added

- Phase 1 deployment engine: npm-workspaces monorepo with Node 24 LTS, strict TypeScript project references, Zod, Vitest, React, and Vite.
- Typed deployment manifest (`deploy/manifest.json`) for development, staging, and production, with runtime validation and a deterministic planner (`create`/`update`/`reuse`/`skip`/`blocked`).
- Cloudflare provider foundation: scoped-token validation, account discovery, permission diagnostics, inventory, plan/apply separation, D1 and private R2 creation, and Worker deployment through Wrangler executed with Node (no shell).
- Loopback graphical setup installer: hardened local server (Host/Origin checks, `HttpOnly` session cookie, CSRF, 64 KB JSON limit, security headers, in-memory token) and a React setup UI with real progress, plan review, explicit `DEPLOY` confirmation, health results, and actionable errors.
- CLI commands `doctor`, `validate`, `plan`, `status`, `update-check`, and `install`, with real exit codes. Tokens are rejected as command-line arguments.
- Minimal deployable `core-api` Worker with `/health`, `/ready`, and `/version`, structured sanitized logging, and tests.
- Read-only GitHub Releases update checker with semver, compatibility evaluation, release metadata, network/rate-limit/invalid-response handling, and version contracts for the future dashboard and Android client.
- Bilingual documentation for the deployment engine, updates and execution, installation, architecture, and roadmap.
- CI now runs `npm ci`, documentation checks, type-checking, tests, and the build.

- Initial repository foundation: project structure, bilingual documentation (`README.md`, `README.fa.md`), architecture and roadmap docs.
- Repository configuration: `.gitignore`, `.editorconfig`, `.gitattributes`, `.npmrc`, `.nvmrc`, `.env.example`, MIT `LICENSE`.
- Governance files: `CONTRIBUTING.md`, `SECURITY.md`, `AI_DEVELOPMENT_GUIDE.md`, Code of Conduct.
- GitHub issue template, pull request template, and a validation workflow.
- `npm run check` documentation and structure validation script.

### Security

- Cloudflare tokens are never accepted as command-line arguments, never returned to the browser, and never written to disk or logs; errors pass through a redactor.
- The setup API requires a loopback origin, a session, a CSRF header, and the literal `DEPLOY` confirmation before any deployment action.
- The installer does not delete Cloudflare resources, including when the setup server stops.

### Notes

- Real Cloudflare provisioning and Worker deployment have not been executed against a live account from this development environment; the code paths are tested only with fake responses.
- No administrator account, authentication, membership, messaging, media API, E2E encryption, React administration dashboard, database migration application, update executor, cleanup flow, or Android client exists yet. Those capabilities remain planned — see the [roadmap](docs/en/development-roadmap.md).
- No npm package is published; `npx kinova` does not work.
