import { appendAudit, recordSystemEvent } from "../audit.js";
import { requireAdmin, requireAuth, requireReauth } from "../auth.js";
import { execute, newId, queryAll, queryFirst, statement } from "../db.js";
import { ApiError, nowIso, readJsonBody, requireString, sha256Hex, success } from "../http.js";
import type { RouteContext } from "../router.js";
import { actorFor } from "./auth.js";
import { ensureProviderCatalog, providerFor, type ProviderRow } from "../storage-providers.js";
import { backupKeyFromEnv, decryptBackup, encryptBackup } from "../backup-crypto.js";
import { readSetting, settingDefinition, validateSettingValue } from "../settings-catalog.js";
import type { StorageProvider } from "../../storage/index.js";

const BACKUP_FORMAT = "kinova-backup";
const BACKUP_VERSION = 1;
const MAX_MANAGED_BACKUP_BYTES = 25 * 1024 * 1024;

const SCOPES = ["settings", "members", "devices", "conversations", "audit", "keys", "files"] as const;
type BackupScope = (typeof SCOPES)[number];

const EXPORT_QUERIES: Record<BackupScope, { table: string; sql: string }[]> = {
  settings: [
    {
      table: "system_settings",
      sql: "SELECT key, value_json, group_name, sensitive, updated_at, updated_by_user_id FROM system_settings",
    },
  ],
  members: [
    {
      table: "users",
      sql: "SELECT id, email, display_name, status, created_at, updated_at FROM users",
    },
    {
      table: "family_members",
      sql: "SELECT id, user_id, role, status, joined_at, last_active_at, note FROM family_members",
    },
  ],
  devices: [
    {
      table: "devices",
      sql: "SELECT id, member_id, name, os, model, current_key_id, registered_at, last_active_at, status, revoked_at FROM devices",
    },
    {
      table: "device_keys",
      sql: "SELECT id, device_id, version, public_key, alg, created_at, retired_at FROM device_keys",
    },
  ],
  conversations: [
    {
      table: "conversations",
      sql: "SELECT id, title, kind, encryption_mode, created_by_member_id, status, created_at, updated_at FROM conversations",
    },
    {
      table: "conversation_members",
      sql: "SELECT conversation_id, member_id, role, joined_at, left_at FROM conversation_members",
    },
  ],
  audit: [
    {
      table: "audit_logs",
      sql: "SELECT id, at, actor_type, actor_id, action, target_type, target_id, result, severity, detail_json, ip, prev_hash, hash FROM audit_logs",
    },
  ],
  keys: [
    {
      table: "admin_key_versions",
      sql: "SELECT id, admin_account_id, version, public_key, alg, status, created_at, retired_at FROM admin_key_versions",
    },
    {
      table: "key_recovery_records",
      sql: "SELECT id, admin_key_version_id, status, location, note, created_at, last_verified_at FROM key_recovery_records",
    },
  ],
  files: [
    {
      table: "attachments",
      sql: "SELECT id, message_id, conversation_id, uploaded_by_member_id, name, mime_type, size_bytes, kind, provider_id, storage_key, encryption_mode, checksum_sha256, checksum_source, status, created_at, stored_at, deleted_at FROM attachments",
    },
    {
      table: "storage_objects",
      sql: "SELECT id, attachment_id, provider_id, object_key, size_bytes, checksum, created_at FROM storage_objects",
    },
  ],
};

interface BackupJobRow {
  id: string;
  mode: "manual" | "scheduled";
  status: "running" | "success" | "failed";
  started_at: string;
  finished_at: string | null;
  destination_provider_id: string | null;
  size_bytes: number | null;
  checksum: string | null;
  error: string | null;
  scope_json: string;
  created_by_user_id: string | null;
}

interface BackupVersionRow {
  id: string;
  job_id: string;
  version: number;
  storage_key: string;
  size_bytes: number;
  checksum: string;
  created_at: string;
  verified_at: string | null;
}

interface BackupDocument {
  format: string;
  version: number;
  createdAt: string;
  scope: BackupScope[];
  tables: Record<string, Record<string, unknown>[]>;
}

function parseScope(value: unknown, fallback: BackupScope[]): BackupScope[] {
  if (value === undefined) return fallback;
  if (!Array.isArray(value) || value.length === 0) {
    throw new ApiError(400, "validation_error", "scope must be a non-empty array.");
  }
  const scope = [...new Set(value.map((entry) => String(entry)))] as string[];
  const invalid = scope.filter((entry) => !SCOPES.includes(entry as BackupScope));
  if (invalid.length > 0) {
    throw new ApiError(400, "validation_error", `Unknown backup scope: ${invalid.join(", ")}.`);
  }
  return scope as BackupScope[];
}

export function backupKeyConfigured(env: { KINOVA_BACKUP_KEY?: string }): boolean {
  return backupKeyFromEnv(env.KINOVA_BACKUP_KEY) !== null;
}

async function destinationProvider(
  ctx: RouteContext,
  preferredId: string | null,
): Promise<{ row: ProviderRow; provider: StorageProvider }> {
  const db = ctx.env.KINOVA_DB!;
  await ensureProviderCatalog(db, ctx.env);
  const row = preferredId
    ? await queryFirst<ProviderRow>(
        db,
        `SELECT id, kind, name, status, is_default, path, error, last_check_at, created_at, updated_at
           FROM storage_providers WHERE id = ?`,
        preferredId,
      )
    : await queryFirst<ProviderRow>(
        db,
        `SELECT id, kind, name, status, is_default, path, error, last_check_at, created_at, updated_at
           FROM storage_providers WHERE is_default = 1 LIMIT 1`,
      );
  if (!row) throw new ApiError(404, "provider_not_found", "The backup destination was not found.");
  if (row.status !== "connected") {
    throw new ApiError(409, "provider_not_connected", "The backup destination is not connected.");
  }
  const provider = providerFor(row, ctx.env);
  if (!provider) {
    throw new ApiError(503, "storage_not_configured", "The backup destination credentials are missing.");
  }
  return { row, provider };
}

async function exportScope(
  db: D1Database,
  scope: BackupScope[],
  now: () => Date,
): Promise<BackupDocument> {
  const tables: Record<string, Record<string, unknown>[]> = {};
  for (const entry of scope) {
    for (const query of EXPORT_QUERIES[entry]) {
      tables[query.table] = await queryAll<Record<string, unknown>>(db, query.sql);
    }
  }
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: now().toISOString(),
    scope,
    tables,
  };
}

function providerErrorMessage(error: unknown): string {
  return error instanceof Error ? error.name : "unknown";
}

export async function listBackups(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  const jobs = await queryAll<BackupJobRow>(
    db,
    `SELECT id, mode, status, started_at, finished_at, destination_provider_id, size_bytes, checksum, error, scope_json, created_by_user_id
       FROM backup_jobs ORDER BY started_at DESC LIMIT 50`,
  );
  const versions = await queryAll<BackupVersionRow>(
    db,
    `SELECT id, job_id, version, storage_key, size_bytes, checksum, created_at, verified_at
       FROM backup_versions ORDER BY version DESC LIMIT 200`,
  );
  const policy = await queryFirst<{
    id: string;
    schedule_cron: string | null;
    scope_json: string;
    destination_provider_id: string | null;
    keep_copies: number;
    include_settings: number;
    updated_at: string;
    updated_by_user_id: string;
  }>(db, "SELECT id, schedule_cron, scope_json, destination_provider_id, keep_copies, include_settings, updated_at, updated_by_user_id FROM backup_policies WHERE id = 'default'");
  return success({
    backupKeyConfigured: backupKeyConfigured(ctx.env),
    scheduleRunner: false,
    jobs: jobs.map((job) => ({
      id: job.id,
      mode: job.mode,
      status: job.status,
      startedAt: job.started_at,
      finishedAt: job.finished_at,
      destinationProviderId: job.destination_provider_id,
      sizeBytes: job.size_bytes,
      checksum: job.checksum,
      error: job.error,
      scope: JSON.parse(job.scope_json) as string[],
      createdByUserId: job.created_by_user_id,
      versions: versions
        .filter((version) => version.job_id === job.id)
        .map((version) => ({
          id: version.id,
          version: Number(version.version),
          storageKey: version.storage_key,
          sizeBytes: Number(version.size_bytes),
          checksum: version.checksum,
          createdAt: version.created_at,
          verifiedAt: version.verified_at,
        })),
    })),
    policy: policy
      ? {
          scheduleCron: policy.schedule_cron,
          scope: JSON.parse(policy.scope_json) as string[],
          destinationProviderId: policy.destination_provider_id,
          keepCopies: Number(policy.keep_copies),
          includeSettings: policy.include_settings === 1,
          updatedAt: policy.updated_at,
          updatedByUserId: policy.updated_by_user_id,
        }
      : null,
  });
}

export async function runBackup(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  const key = backupKeyFromEnv(ctx.env.KINOVA_BACKUP_KEY);
  if (!key) {
    throw new ApiError(
      503,
      "backup_key_missing",
      "Set KINOVA_BACKUP_KEY (base64 32 bytes) before running backups; plaintext exports are never written.",
    );
  }
  let body: Record<string, unknown> = {};
  if ((ctx.request.headers.get("content-type") ?? "").includes("application/json")) {
    body = await readJsonBody(ctx.request);
  }
  const scope = parseScope(body["scope"], ["settings", "members", "devices"]);
  const preferred = typeof body["destinationProviderId"] === "string" ? body["destinationProviderId"] : null;
  const { row: destination, provider } = await destinationProvider(ctx, preferred);
  const jobId = newId();
  const startedAt = nowIso(ctx.now);
  await execute(
    db,
    `INSERT INTO backup_jobs
       (id, mode, status, started_at, finished_at, destination_provider_id, size_bytes, checksum, error, scope_json, created_by_user_id)
     VALUES (?, 'manual', 'running', ?, NULL, ?, NULL, NULL, NULL, ?, ?)`,
    jobId,
    startedAt,
    destination.id,
    JSON.stringify(scope),
    auth.user.id,
  );

  try {
    const document = await exportScope(db, scope, ctx.now);
    const plain = new TextEncoder().encode(JSON.stringify(document));
    const encrypted = await encryptBackup(plain, key);
    const checksum = await sha256Hex(encrypted.payload);
    const stored = await provider.upload({
      name: `kinova-backup-${startedAt.replace(/[:.]/g, "-")}.enc`,
      mimeType: "application/octet-stream",
      sizeBytes: encrypted.payload.byteLength,
      content: encrypted.payload,
    });
    const latest = await queryFirst<{ version: number }>(
      db,
      "SELECT MAX(version) AS version FROM backup_versions",
    );
    const version = Number(latest?.version ?? 0) + 1;
    const finishedAt = nowIso(ctx.now);
    const versionId = newId();
    await db.batch([
      statement(
        db,
        "UPDATE backup_jobs SET status = 'success', finished_at = ?, size_bytes = ?, checksum = ? WHERE id = ?",
        finishedAt,
        encrypted.payload.byteLength,
        checksum,
        jobId,
      ),
      statement(
        db,
        `INSERT INTO backup_versions (id, job_id, version, storage_key, size_bytes, checksum, created_at, verified_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
        versionId,
        jobId,
        version,
        stored.id,
        encrypted.payload.byteLength,
        checksum,
        finishedAt,
      ),
    ]);

    const keepRaw = Number(await readSetting(db, "backup.keepCopies"));
    const keep = Number.isFinite(keepRaw) && keepRaw >= 1 ? Math.min(90, Math.floor(keepRaw)) : 7;
    const oldVersions = await queryAll<BackupVersionRow>(
      db,
      `SELECT id, job_id, version, storage_key, size_bytes, checksum, created_at, verified_at
         FROM backup_versions ORDER BY version DESC LIMIT -1 OFFSET ?`,
      keep,
    );
    for (const old of oldVersions) {
      const oldJob = await queryFirst<{ destination_provider_id: string | null }>(
        db,
        "SELECT destination_provider_id FROM backup_jobs WHERE id = ?",
        old.job_id,
      );
      if (oldJob?.destination_provider_id) {
        const oldProviderRow = await queryFirst<ProviderRow>(
          db,
          `SELECT id, kind, name, status, is_default, path, error, last_check_at, created_at, updated_at
             FROM storage_providers WHERE id = ?`,
          oldJob.destination_provider_id,
        );
        const oldProvider = oldProviderRow ? providerFor(oldProviderRow, ctx.env) : null;
        if (oldProvider) {
          try {
            await oldProvider.delete(old.storage_key);
          } catch {
            // Retention cleanup is best-effort.
          }
        }
      }
      await db.batch([
        statement(db, "DELETE FROM backup_versions WHERE id = ?", old.id),
        statement(db, "DELETE FROM backup_jobs WHERE id = ?", old.job_id),
      ]);
    }

    await appendAudit(
      db,
      {
        ...actorFor(auth),
        action: "backup.run",
        targetType: "backup",
        targetId: jobId,
        result: "success",
        detail: { scope, destinationProviderId: destination.id, sizeBytes: encrypted.payload.byteLength, checksum, version },
      },
      ctx.now,
    );
    return success(
      {
        jobId,
        status: "success",
        version,
        checksum,
        sizeBytes: encrypted.payload.byteLength,
        destinationProviderId: destination.id,
        scope,
      },
      undefined,
      201,
    );
  } catch (error) {
    await execute(
      db,
      "UPDATE backup_jobs SET status = 'failed', finished_at = ?, error = ? WHERE id = ?",
      nowIso(ctx.now),
      providerErrorMessage(error),
      jobId,
    );
    await appendAudit(
      db,
      {
        ...actorFor(auth),
        action: "backup.run",
        targetType: "backup",
        targetId: jobId,
        result: "failure",
        severity: "warning",
        detail: { scope, destinationProviderId: destination.id, error: providerErrorMessage(error) },
      },
      ctx.now,
    );
    if (error instanceof ApiError) throw error;
    throw new ApiError(502, "backup_failed", "The backup could not be written to the destination provider.");
  }
}

async function jobWithVersion(
  db: D1Database,
  id: string,
): Promise<{ job: BackupJobRow; version: BackupVersionRow | null }> {
  const job = await queryFirst<BackupJobRow>(
    db,
    `SELECT id, mode, status, started_at, finished_at, destination_provider_id, size_bytes, checksum, error, scope_json, created_by_user_id
       FROM backup_jobs WHERE id = ?`,
    id,
  );
  if (!job) throw new ApiError(404, "not_found", "The backup was not found.");
  const version = await queryFirst<BackupVersionRow>(
    db,
    `SELECT id, job_id, version, storage_key, size_bytes, checksum, created_at, verified_at
       FROM backup_versions WHERE job_id = ? ORDER BY version DESC LIMIT 1`,
    id,
  );
  return { job, version };
}

async function downloadVersion(
  ctx: RouteContext,
  job: BackupJobRow,
  version: BackupVersionRow,
): Promise<Uint8Array> {
  if (Number(version.size_bytes) > MAX_MANAGED_BACKUP_BYTES) {
    throw new ApiError(
      413,
      "backup_too_large",
      "This backup exceeds the 25 MiB in-Worker processing limit. Verify it with a provider-side tool.",
    );
  }
  if (!job.destination_provider_id) {
    throw new ApiError(409, "backup_destination_missing", "The backup has no recorded destination.");
  }
  const providerRow = await queryFirst<ProviderRow>(
    ctx.env.KINOVA_DB!,
    `SELECT id, kind, name, status, is_default, path, error, last_check_at, created_at, updated_at
       FROM storage_providers WHERE id = ?`,
    job.destination_provider_id,
  );
  const provider = providerRow ? providerFor(providerRow, ctx.env) : null;
  if (!provider) {
    throw new ApiError(503, "storage_not_configured", "The backup destination credentials are missing.");
  }
  try {
    const result = await provider.download(version.storage_key);
    return new Uint8Array(await new Response(result.body).arrayBuffer());
  } catch {
    throw new ApiError(502, "backup_download_failed", "The backup object could not be downloaded.");
  }
}

export async function getBackup(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  const { job, version } = await jobWithVersion(db, ctx.params["id"] ?? "");
  const versions = await queryAll<BackupVersionRow>(
    db,
    `SELECT id, job_id, version, storage_key, size_bytes, checksum, created_at, verified_at
       FROM backup_versions WHERE job_id = ? ORDER BY version DESC`,
    job.id,
  );
  return success({
    id: job.id,
    mode: job.mode,
    status: job.status,
    startedAt: job.started_at,
    finishedAt: job.finished_at,
    destinationProviderId: job.destination_provider_id,
    sizeBytes: job.size_bytes,
    checksum: job.checksum ?? version?.checksum ?? null,
    error: job.error,
    scope: JSON.parse(job.scope_json) as string[],
    createdByUserId: job.created_by_user_id,
    versions: versions.map((entry) => ({
      id: entry.id,
      version: Number(entry.version),
      storageKey: entry.storage_key,
      sizeBytes: Number(entry.size_bytes),
      checksum: entry.checksum,
      createdAt: entry.created_at,
      verifiedAt: entry.verified_at,
    })),
  });
}

export async function verifyBackup(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  const { job, version } = await jobWithVersion(db, ctx.params["id"] ?? "");
  if (!version) throw new ApiError(409, "no_version", "The backup has no stored version.");
  const payload = await downloadVersion(ctx, job, version);
  const checksum = await sha256Hex(payload);
  const valid = checksum === version.checksum;
  if (valid) {
    await execute(db, "UPDATE backup_versions SET verified_at = ? WHERE id = ?", nowIso(ctx.now), version.id);
  }
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "backup.verify",
      targetType: "backup",
      targetId: job.id,
      result: valid ? "success" : "failure",
      severity: valid ? "info" : "critical",
      detail: { checksum, expected: version.checksum },
    },
    ctx.now,
  );
  return success({ valid, checksum, expectedChecksum: version.checksum, verifiedAt: valid ? nowIso(ctx.now) : null });
}

async function loadBackupDocument(
  ctx: RouteContext,
  job: BackupJobRow,
  version: BackupVersionRow,
): Promise<BackupDocument> {
  const key = backupKeyFromEnv(ctx.env.KINOVA_BACKUP_KEY);
  if (!key) {
    throw new ApiError(503, "backup_key_missing", "KINOVA_BACKUP_KEY is required to decrypt backups.");
  }
  const payload = await downloadVersion(ctx, job, version);
  const checksum = await sha256Hex(payload);
  if (checksum !== version.checksum) {
    throw new ApiError(422, "backup_checksum_mismatch", "The backup object does not match its recorded checksum.");
  }
  const plain = await decryptBackup(payload, key);
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(plain));
  } catch {
    throw new ApiError(422, "backup_corrupt", "The backup document is not valid JSON.");
  }
  const document = parsed as BackupDocument;
  if (document.format !== BACKUP_FORMAT) {
    throw new ApiError(422, "backup_invalid_format", "The object is not a Kinova backup.");
  }
  if (document.version !== BACKUP_VERSION) {
    throw new ApiError(
      409,
      "backup_version_incompatible",
      `Backup version ${document.version} is not compatible with this server (version ${BACKUP_VERSION}).`,
    );
  }
  return document;
}

async function settingsDiff(
  db: D1Database,
  document: BackupDocument,
): Promise<{ key: string; current: unknown; backup: unknown }[]> {
  const rows = document.tables["system_settings"] ?? [];
  const currentRows = await queryAll<{ key: string; value_json: string }>(
    db,
    "SELECT key, value_json FROM system_settings",
  );
  const current = new Map(
    currentRows.map((row) => {
      try {
        return [row.key, JSON.parse(row.value_json) as unknown] as const;
      } catch {
        return [row.key, null] as const;
      }
    }),
  );
  const diff: { key: string; current: unknown; backup: unknown }[] = [];
  for (const row of rows) {
    if (typeof row.key !== "string" || typeof row.value_json !== "string") continue;
    if (!settingDefinition(row.key)) continue;
    let value: unknown;
    try {
      value = JSON.parse(row.value_json);
    } catch {
      continue;
    }
    const existing = current.get(row.key);
    if (JSON.stringify(existing) !== JSON.stringify(value)) {
      diff.push({ key: row.key, current: existing ?? null, backup: value });
    }
  }
  return diff;
}

export async function previewRestore(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  const { job, version } = await jobWithVersion(db, ctx.params["id"] ?? "");
  if (!version) throw new ApiError(409, "no_version", "The backup has no stored version.");
  const document = await loadBackupDocument(ctx, job, version);
  const diff = await settingsDiff(db, document);
  const counts = Object.fromEntries(
    Object.entries(document.tables).map(([table, rows]) => [table, rows.length]),
  );
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "backup.restore_preview",
      targetType: "backup",
      targetId: job.id,
      result: "success",
      detail: { changedSettings: diff.length },
    },
    ctx.now,
  );
  return success({
    backupVersion: document.version,
    createdAt: document.createdAt,
    scope: document.scope,
    counts,
    settingsChanges: diff.slice(0, 200),
    restorableScopes: ["settings"],
    unsupportedScopeNote:
      "Only settings are restored through this API. Full data restore uses D1 Time Travel in the Cloudflare dashboard.",
  });
}

export async function restoreBackup(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  await requireReauth(ctx.request, ctx.env, auth, ctx.now);
  const { job, version } = await jobWithVersion(db, ctx.params["id"] ?? "");
  if (!version) throw new ApiError(409, "no_version", "The backup has no stored version.");
  const body = await readJsonBody(ctx.request);
  const reason = requireString(body, "reason", { minLength: 10, maxLength: 500 });
  if (body["confirmation"] !== "RESTORE") {
    throw new ApiError(400, "confirmation_required", 'Send confirmation: "RESTORE" to apply settings.');
  }
  const scope = parseScope(body["scope"], ["settings"]);
  if (scope.some((entry) => entry !== "settings")) {
    throw new ApiError(
      422,
      "restore_scope_unsupported",
      "Only the settings scope can be restored through the API. Use D1 Time Travel for full data restores.",
    );
  }
  const document = await loadBackupDocument(ctx, job, version);
  const rows = document.tables["system_settings"] ?? [];
  const timestamp = nowIso(ctx.now);
  const statements: D1PreparedStatement[] = [];
  const applied: string[] = [];
  for (const row of rows) {
    if (typeof row.key !== "string" || typeof row.value_json !== "string") continue;
    const definition = settingDefinition(row.key);
    if (!definition) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(row.value_json);
    } catch {
      continue;
    }
    const value = validateSettingValue(definition, parsed);
    const existing = await queryFirst<{ value_json: string }>(
      db,
      "SELECT value_json FROM system_settings WHERE key = ?",
      row.key,
    );
    if (existing && existing.value_json === JSON.stringify(value)) continue;
    statements.push(
      db
        .prepare("UPDATE system_settings SET value_json = ?, updated_at = ?, updated_by_user_id = ? WHERE key = ?")
        .bind(JSON.stringify(value), timestamp, auth.user.id, row.key),
    );
    statements.push(
      db
        .prepare(
          `INSERT INTO setting_history (id, key, old_value_json, new_value_json, actor_user_id, at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(newId(), row.key, existing?.value_json ?? null, JSON.stringify(value), auth.user.id, timestamp),
    );
    applied.push(row.key);
  }
  if (statements.length > 0) await db.batch(statements);
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "backup.restore",
      targetType: "backup",
      targetId: job.id,
      result: "success",
      severity: "critical",
      detail: { reason, appliedSettings: applied.length, scope },
    },
    ctx.now,
  );
  await recordSystemEvent(
    db,
    { type: "backup.restored", severity: "critical", detail: { jobId: job.id, applied: applied.length } },
    ctx.now,
  );
  return success({ restored: true, appliedSettings: applied, scope });
}

export async function deleteBackup(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  const { job } = await jobWithVersion(db, ctx.params["id"] ?? "");
  const versions = await queryAll<BackupVersionRow>(
    db,
    "SELECT id, job_id, version, storage_key, size_bytes, checksum, created_at, verified_at FROM backup_versions WHERE job_id = ?",
    job.id,
  );
  if (job.destination_provider_id) {
    const providerRow = await queryFirst<ProviderRow>(
      db,
      `SELECT id, kind, name, status, is_default, path, error, last_check_at, created_at, updated_at
         FROM storage_providers WHERE id = ?`,
      job.destination_provider_id,
    );
    const provider = providerRow ? providerFor(providerRow, ctx.env) : null;
    if (provider) {
      for (const version of versions) {
        try {
          await provider.delete(version.storage_key);
        } catch {
          // Best effort; metadata removal still proceeds.
        }
      }
    }
  }
  await db.batch([
    statement(db, "DELETE FROM backup_versions WHERE job_id = ?", job.id),
    statement(db, "DELETE FROM backup_jobs WHERE id = ?", job.id),
  ]);
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "backup.delete",
      targetType: "backup",
      targetId: job.id,
      result: "success",
      severity: "warning",
      detail: { versions: versions.length },
    },
    ctx.now,
  );
  return success({ deleted: true });
}

export async function getBackupPolicy(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  const policy = await queryFirst<{
    schedule_cron: string | null;
    scope_json: string;
    destination_provider_id: string | null;
    keep_copies: number;
    include_settings: number;
    updated_at: string;
    updated_by_user_id: string;
  }>(
    db,
    "SELECT schedule_cron, scope_json, destination_provider_id, keep_copies, include_settings, updated_at, updated_by_user_id FROM backup_policies WHERE id = 'default'",
  );
  return success({
    policy: policy
      ? {
          scheduleCron: policy.schedule_cron,
          scope: JSON.parse(policy.scope_json) as string[],
          destinationProviderId: policy.destination_provider_id,
          keepCopies: Number(policy.keep_copies),
          includeSettings: policy.include_settings === 1,
          updatedAt: policy.updated_at,
          updatedByUserId: policy.updated_by_user_id,
        }
      : null,
    scheduleRunner: false,
  });
}

export async function updateBackupPolicy(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  const body = await readJsonBody(ctx.request);
  const scope = parseScope(body["scope"], ["settings", "members", "devices"]);
  const keepValue = body["keepCopies"];
  if (
    keepValue !== undefined &&
    (typeof keepValue !== "number" || !Number.isInteger(keepValue) || keepValue < 1 || keepValue > 90)
  ) {
    throw new ApiError(400, "validation_error", "keepCopies must be an integer between 1 and 90.");
  }
  const keepRaw = typeof keepValue === "number" ? keepValue : 7;
  const scheduleCron = body["scheduleCron"];
  if (scheduleCron !== undefined && scheduleCron !== null) {
    if (typeof scheduleCron !== "string" || !/^\S+\s+\S+\s+\S+\s+\S+\s+\S+$/.test(scheduleCron.trim())) {
      throw new ApiError(400, "validation_error", "scheduleCron must be a five-field cron expression.");
    }
  }
  const destinationId = body["destinationProviderId"];
  if (destinationId !== undefined && destinationId !== null) {
    if (typeof destinationId !== "string") {
      throw new ApiError(400, "validation_error", "destinationProviderId must be a string.");
    }
    const row = await queryFirst<{ status: string }>(
      db,
      "SELECT status FROM storage_providers WHERE id = ?",
      destinationId,
    );
    if (!row) throw new ApiError(404, "provider_not_found", "The destination provider was not found.");
    if (row.status !== "connected") {
      throw new ApiError(409, "provider_not_connected", "The destination provider is not connected.");
    }
  }
  const includeSettings = body["includeSettings"] === undefined ? true : body["includeSettings"] === true;
  const timestamp = nowIso(ctx.now);
  await execute(
    db,
    `INSERT INTO backup_policies
       (id, schedule_cron, scope_json, destination_provider_id, keep_copies, include_settings, updated_at, updated_by_user_id)
     VALUES ('default', ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET
       schedule_cron = excluded.schedule_cron,
       scope_json = excluded.scope_json,
       destination_provider_id = excluded.destination_provider_id,
       keep_copies = excluded.keep_copies,
       include_settings = excluded.include_settings,
       updated_at = excluded.updated_at,
       updated_by_user_id = excluded.updated_by_user_id`,
    scheduleCron === undefined || scheduleCron === null ? null : String(scheduleCron).trim(),
    JSON.stringify(scope),
    destinationId === undefined ? null : (destinationId as string | null),
    keepRaw,
    includeSettings ? 1 : 0,
    timestamp,
    auth.user.id,
  );
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "backup.policy_update",
      targetType: "backup_policy",
      targetId: "default",
      result: "success",
      severity: "warning",
      detail: { scope, keepCopies: keepRaw, includeSettings, scheduleCron: scheduleCron ?? null },
    },
    ctx.now,
  );
  return success({ updated: true, scheduleRunner: false });
}
