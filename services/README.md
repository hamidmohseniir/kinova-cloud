# `services/` — Backend services

**Status: Phase 1 — health-only Worker implemented.**

- `core-api/` — a minimal Cloudflare Worker exposing `GET /health`, `GET /ready`, and `GET /version` with structured, sanitized logging. Readiness checks D1 only when a database binding is configured; an unconfigured or failing database yields a non-ready response, not a false success.

The business API (membership, invitations, messaging, media, administration) is planned for later phases. Relational data will live in Cloudflare D1; media and objects in private Cloudflare R2 buckets.

See [docs/en/architecture-overview.md](../docs/en/architecture-overview.md) and [docs/en/deployment-engine.md](../docs/en/deployment-engine.md).
