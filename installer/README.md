# `installer/` — Bootstrap installer and deployment engine

**Status: Phase 1 — implemented, not production-ready.**

This package contains:

- `bin/kinova.mjs` — CLI entry point (`npm run kinova -- <command>`).
- `src/commands.ts` — `doctor`, `validate`, `plan`, `status`, `update-check`, `install`.
- `src/orchestrator.ts` — validation, planning, apply, health checks, deployment state.
- `src/server.ts` — loopback-only setup API with session, origin, CSRF, and body limits.
- `src/bundle.ts` — live Cloudflare provider, provisioner, and Wrangler deployer wiring.
- `ui/` — React + Vite setup interface.

```bash
npm run build
npm run kinova -- install
```

The server binds to `127.0.0.1:4317` and keeps Cloudflare tokens in memory only. Real provisioning and Worker deployment have not been verified against a live Cloudflare account from this development environment. See [docs/en/deployment-engine.md](../docs/en/deployment-engine.md).
