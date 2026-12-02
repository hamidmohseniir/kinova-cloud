# `packages/` — Shared packages

**Status: Phase 1 — implemented.**

- `manifest/` — Zod schema, runtime validation, and the deterministic deployment planner.
- `cloudflare/` — Cloudflare API client, provider diagnostics and inventory, provisioner, plan application, secret redaction, and the Wrangler Worker deployer.
- `update/` — semver utilities, compatibility evaluation, release metadata contracts, and the read-only GitHub Releases checker.

These are npm workspace packages consumed by `installer/` and `services/core-api`. Tests run against the TypeScript sources through Vitest aliases.

See [docs/en/deployment-engine.md](../docs/en/deployment-engine.md).
