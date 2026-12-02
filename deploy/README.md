# `deploy/` — Deployment manifest

**Status: Phase 1 — implemented.**

This directory contains the deployment manifest consumed by the installer:

- `manifest.json` — environments (`development`, `staging`, `production`), Workers, D1 databases, R2 buckets, secret names, health checks, and versions.

File storage defaults to Google Drive (connected in the installer through OAuth; the refresh token is uploaded as a Worker secret). The R2 bucket definitions are kept for a future alternative provider; when Google Drive is the storage provider the planner marks them `provided`, so new installations do not provision a bucket, and R2 checks only run when R2 is actually selected.

The installer and planner live in [`installer/`](../installer/README.md) and [`packages/manifest`](../packages/manifest). The manifest is validated at runtime; it never contains secret values or credentials.

See [docs/en/deployment-engine.md](../docs/en/deployment-engine.md).
