# `services/` — Backend services

**Status: Phase 1 — health/version Worker plus the Google Drive file API.**

- `core-api/` — a Cloudflare Worker exposing `GET /health`, `GET /ready`, and `GET /version` with structured, sanitized logging, plus a file API (upload, list, download, delete, quota) that stores bytes in the family's Google Drive and metadata in D1. The file API requires a Bearer administrator token until member authentication exists.

The business API (membership, invitations, messaging, administration) is planned for later phases. Relational data lives in Cloudflare D1; private files live in the family's Google Drive. R2 remains an optional future provider.

See [docs/en/architecture-overview.md](../docs/en/architecture-overview.md) and [docs/en/deployment-engine.md](../docs/en/deployment-engine.md).
