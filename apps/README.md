# `apps/` — Administration dashboard

**Status: `admin` panel implemented (frontend + mock data layer).**

## `apps/admin` (`@kinova/admin`)

React + TypeScript + Vite single-page admin panel with a Persian-RTL design system (light/dark), hash routing, and an in-memory mock service layer. Pages: dashboard, members, devices, conversations, files, storage providers, backup & restore, settings & policies, monitoring, activity logs, security & access, admin profile.

```bash
npm run dev   -w @kinova/admin   # local dev server (Vite)
npm run build -w @kinova/admin   # typecheck + production build to apps/admin/dist
npm run test  -w @kinova/admin   # unit tests (Vitest)
```

Notes and current limitations:

- All data comes from `src/mock/data.ts`; mutations live in `src/state/store.tsx`. The store API mirrors a future REST service, so pages can later be pointed at the real backend without rewrites.
- No network calls, no Cloudflare access, and no real user data. QR codes are illustrative shapes and are explicitly labelled as non-scannable.
- Actions that require the backend today (password change, avatar upload, provider credential setup, key rotation) are disabled or acknowledge-only with an explanatory toast.
- Persian RTL is the primary locale; the layout uses logical properties and the direction is ready for an English/LTR locale.

**Security:** the dashboard talks only to the backend API. It must never receive privileged Cloudflare credentials, and the admin's private key must never be stored in the Worker or D1.

See [docs/en/architecture-overview.md](../docs/en/architecture-overview.md).
