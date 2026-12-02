# `services/` — Backend services

**Status: planned — not implemented yet.**

This directory will contain the Kinova **backend APIs**, intended to run on Cloudflare Workers:

- Core API (membership, invitations, shared data).
- Authentication and private family membership.
- Invitation / link / QR device onboarding.
- Messaging API (gated behind a real end-to-end encryption design).
- Media API and storage policies (private R2).
- Administrative API (kept separate from member-facing APIs).

Relational data lives in Cloudflare D1; media and objects live in private Cloudflare R2 buckets.

**Topology note:** not every logical module needs its own Worker. Modules may share a Worker initially and be split later when justified. See [docs/en/architecture-overview.md](../docs/en/architecture-overview.md).
