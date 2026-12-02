# Migrations

**Status: no migrations yet (schema version 0).**

This directory will hold ordered, reviewable Cloudflare D1 migrations for the
Kinova core API. The canonical migration version is recorded in
[`deploy/manifest.json`](../../../deploy/manifest.json) under each environment's
`migrations` field and must match the `schemaVersion` of the `core-db` component.

The deployment engine does **not** apply migrations in this phase. Applying D1
migrations is documented as remaining work for the phase that introduces the
first real schema.
