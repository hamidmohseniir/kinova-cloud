# `packages/` — Shared packages

**Status: planned — not implemented yet.**

This directory will contain **shared TypeScript packages** used across the platform, for example:

- Shared type and schema definitions.
- Generated or hand-written API clients from the OpenAPI contract.
- Configuration and constant helpers.
- Validation and utility code shared by `deploy/`, `services/`, and `apps/`.

Keep packages small and focused. As packages are added, introduce npm workspaces at the repository root in the same change.
