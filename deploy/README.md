# `deploy/` — Deployment manifest

**Status: Phase 1 — implemented.**

This directory contains the deployment manifest consumed by the installer:

- `manifest.json` — environments (`development`, `staging`, `production`), Workers, D1 databases, R2 buckets, secret names, health checks, and versions.

The installer and planner live in [`installer/`](../installer/README.md) and [`packages/manifest`](../packages/manifest). The manifest is validated at runtime; it never contains secret values or credentials.

See [docs/en/deployment-engine.md](../docs/en/deployment-engine.md).
