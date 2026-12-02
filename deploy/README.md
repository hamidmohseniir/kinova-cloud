# `deploy/` — Installation and deployment tooling

**Status: planned — not implemented yet.**

This directory will contain the Kinova **bootstrap installer and deployment engine**:

- Prerequisite checks.
- Secure Cloudflare credential capture (kept out of the browser and the repository).
- API token scope validation and account/resource inspection.
- A dry-run plan of intended resource changes.
- Provisioning of Workers, D1, and R2, followed by explicit confirmation.
- Deployment history and verification.

Intended stack: Node.js + TypeScript, using Wrangler and supported Cloudflare APIs.

**Security:** privileged Cloudflare credentials must stay in this deployment environment and must never reach the browser, the dashboard, or the Android client.

Nothing here is functional yet. The intended workflow is described in [docs/en/installation-overview.md](../docs/en/installation-overview.md).
