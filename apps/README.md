# `apps/` — Administration dashboard

**Status: `admin` panel implemented and connected to the real Worker API (Phase 3).**

## `apps/admin` (`@kinova/admin`)

React + TypeScript + Vite single-page admin panel with a Persian-RTL design system (light/dark) and hash routing. Pages: dashboard, members, devices, conversations, files, storage providers, backup & restore, settings & policies, monitoring, activity logs, security & access, admin profile.

```bash
npm run dev   -w @kinova/admin   # local dev server (Vite)
npm run build -w @kinova/admin   # typecheck + production build to apps/admin/dist
```

Unit and integration tests run from the repository root:

```bash
npx vitest run apps/admin
```

### How it connects

- Runtime API discovery resolves the base URL, installation id, API version, and
  capabilities before any protected request. Same-origin `/api/v1` is the default; a
  separate origin is configured via `kinova-runtime-config.json` and the server's
  `KINOVA_ALLOWED_ORIGINS`. See [admin runtime configuration](../docs/en/admin-runtime.md).
- The access token is kept in memory; the refresh token is the HttpOnly
  `kinova_refresh` cookie. No sensitive tokens are written to `localStorage`.
- Every page reads and mutates through the typed API client in
  `src/lib/api`. Unsupported backend capabilities are shown explicitly instead of
  pretending success: message content is ciphertext and not readable from the panel,
  MFA/password change/avatar upload are unsupported, backups have no scheduler and
  restore is settings-only, and provider/trend/uptime data is limited to what the
  API actually measures.
- Mock data (`src/mock/data.ts`) is available only as an explicit development mode:
  `VITE_KINOVA_ADMIN_MODE=mock` with a Vite dev server (`DEV`). It is never selected
  in a production build and never used as a silent fallback.
- `VITE_KINOVA_API_BASE_URL` is a dev-only override; production builds ignore it.

**Security:** the dashboard talks only to the backend API. It must never receive privileged Cloudflare credentials, and the admin's private key must never be stored in the Worker or D1.

See [runtime configuration](../docs/en/admin-runtime.md) and
[architecture overview](../docs/en/architecture-overview.md).
