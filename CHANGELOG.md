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
- CI now runs `npm ci`, documentation checks, type-checking, tests, the build, and a package dry-run.

### Distribution

- The root package is now the publishable `kinova-cloud` npm package (`bin.kinova` → `installer/bin/kinova.mjs`), with the private workspace code bundled into `installer/dist/cli.js` by esbuild and runtime assets (manifest, Worker source, setup UI, docs, license) declared in `files`. `wrangler` stays a runtime dependency. The npm package name is `kinova-cloud`; the executable remains `kinova`. npm rejected the previous `kinova` name as too similar to the existing `konva` package.
- `npx kinova-cloud install` starts the loopback graphical installer, opens the browser, detects an already-running Kinova installer, reports port conflicts clearly, and shuts down cleanly on Ctrl+C.
- Deployment state (`.kinova/state.json`, generated Wrangler config) is written under the current working directory, so the installed package directory stays untouched; Worker source and UI resolve from the package root.
- `npm run pack:check` inspects the publishable file list; `prepack` rebuilds the CLI bundle before packing.
- `KINOVA_CLOUDFLARE_ACCOUNT_ID` now selects the Cloudflare account for provider discovery instead of being ignored.

### Google Drive storage

- New shared storage package: `StorageProvider` interface with a Google Drive implementation (private folder, resumable uploads, `alt=media` downloads, delete) and OAuth 2.0 helpers with PKCE.
- `core-api` file API: upload, list, download, delete, and quota summary, guarded by a Bearer administrator token with constant-time comparison. File bytes live in Drive; D1 stores only metadata and the Drive file ID.
- D1 migration `0001_files.sql`; ordered migrations are applied by the installer after deployment and tracked in `kinova_migrations`.
- Installer storage step with real OAuth (client ID/secret entered server-side, redirect URI shown and copyable), connect/disconnect/reconnect/change account, quota bar with thresholds, and bilingual English/Persian guidance.
- Post-deploy phase: Worker secrets (`KINOVA_ADMIN_TOKEN`, Google client ID/secret, refresh token) are uploaded through the Cloudflare API before migrations run; the temporary administrator token is shown on the result page.
- Google Drive is the default storage. R2 bucket definitions remain in the manifest but are disabled in every environment.
- Tests cover the OAuth flow, Drive operations, quota, file API authorization, migration splitting/tracking, secret upload, and post-deploy ordering. Live OAuth with a real Google account is still pending.

### Fixed

- `kinova --version` (and `-v`) now prints the package version instead of falling through to help; `install --version` behaves the same.
- `kinova --token <secret>` is rejected with exit code `2` before any output, and tokens remain unsupported as arguments.
- Unknown commands, unknown options, missing option values, and unexpected extra arguments exit with code `2` and a usage hint instead of silently printing help and exiting `0`.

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
- The `kinova-cloud` npm package is publication-ready but **not published**; plain `npx kinova-cloud` will not resolve from the public registry until a maintainer publishes it. The public registry (`registry.npmjs.org`) returned HTTP 404 for the previous `kinova` name during preparation, and the renamed `kinova-cloud` name must also be checked immediately before publishing.
