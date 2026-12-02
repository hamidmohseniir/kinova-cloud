# `apps/` — Administration dashboard

**Status: planned — not implemented yet.**

This directory will contain the **React administration dashboard**:

- Setup flow that consumes the installer's validated state.
- Membership and invitation management.
- Deployment history, health checks, and diagnostics.
- Quota and scheduled-job visibility.

Intended stack: React + TypeScript + Vite.

**Security:** the dashboard talks only to the backend API. It must never receive privileged Cloudflare credentials.

Nothing here is functional yet. See [docs/en/architecture-overview.md](../docs/en/architecture-overview.md).
