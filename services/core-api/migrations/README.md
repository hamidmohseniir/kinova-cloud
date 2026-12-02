# Migrations

This directory holds ordered Cloudflare D1 migrations for the Kinova core API.

- `0001_files.sql` — file index (`files`) used by the worker file API. Bytes live
  in Google Drive; D1 stores metadata and the Drive file identifier only.

## How migrations are applied

The deployment engine (`@kinova/cloudflare`) applies pending migrations to the
environment's first database after the worker deploys, using the Cloudflare D1
HTTP query API (`POST /accounts/{account_id}/d1/database/{database_id}/query`).

- Files are loaded from the environment's `database.migrationsDir` and sorted by
  file name; the file name without `.sql` is the version (for example
  `0001_files`).
- Applied versions are recorded in `kinova_migrations (version, applied_at)`.
- Statements are split on `;` while respecting quoted strings and comments.
  Trigger bodies with `;` inside `BEGIN ... END` are not supported; keep
  migrations to plain DDL/DML.
- Each migration should be re-runnable (`IF NOT EXISTS`, etc.). D1 has no
  cross-request transactions here, so a mid-file failure can leave earlier
  statements applied; versions are only recorded after every statement
  succeeds, and re-running resumes from the start of the failed file.

The `schemaVersion` fields in [`deploy/manifest.json`](../../../deploy/manifest.json)
remain descriptive; the applied-version tracking table is authoritative at
runtime.
