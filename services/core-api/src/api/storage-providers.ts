import { appendAudit } from "./audit.js";
import { requireAdmin, requireAuth, requireReauth } from "./auth.js";
import { execute, queryAll, queryFirst, statement } from "./db.js";
import { ApiError, nowIso, success } from "./http.js";
import type { RouteContext } from "./router.js";
import { actorFor } from "./routes/auth.js";
import type { CoreApiEnv } from "../version.js";
import {
  GoogleDriveStorage,
  R2Storage,
  StorageError,
  type StorageProvider,
  type StorageSnapshot,
} from "../storage/index.js";

export type ProviderKind = "googleDrive" | "r2" | "sftp" | "s3";

export interface ProviderRow {
  id: string;
  kind: ProviderKind;
  name: string;
  status: "connected" | "disconnected" | "error" | "unsupported";
  is_default: number;
  path: string;
  error: string | null;
  last_check_at: string | null;
  created_at: string;
  updated_at: string;
}

interface CatalogEntry {
  id: string;
  kind: ProviderKind;
  name: string;
  status: ProviderRow["status"];
  isDefault: number;
  path: string;
}

const CATALOG: CatalogEntry[] = [
  { id: "sp-google-drive", kind: "googleDrive", name: "Google Drive", status: "disconnected", isDefault: 1, path: "" },
  { id: "sp-cloudflare-r2", kind: "r2", name: "Cloudflare R2", status: "disconnected", isDefault: 0, path: "kinova/" },
  { id: "sp-sftp", kind: "sftp", name: "SFTP server", status: "unsupported", isDefault: 0, path: "" },
  { id: "sp-s3", kind: "s3", name: "S3-compatible storage", status: "unsupported", isDefault: 0, path: "" },
];

export function googleDriveConfigured(env: CoreApiEnv): boolean {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_REFRESH_TOKEN);
}

function initialStatus(entry: CatalogEntry, env: CoreApiEnv): ProviderRow["status"] {
  if (entry.kind === "googleDrive") return googleDriveConfigured(env) ? "connected" : "disconnected";
  if (entry.kind === "r2") return env.KINOVA_MEDIA ? "connected" : "disconnected";
  return "unsupported";
}

export async function ensureProviderCatalog(db: D1Database, env: CoreApiEnv): Promise<void> {
  const timestamp = nowIso(() => new Date());
  const statements = CATALOG.map((entry) =>
    statement(
      db,
      `INSERT OR IGNORE INTO storage_providers
         (id, kind, name, status, is_default, path, config_json, secret_ref, error, last_check_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, '{}', NULL, NULL, NULL, ?, ?)`,
      entry.id,
      entry.kind,
      entry.name,
      initialStatus(entry, env),
      entry.isDefault,
      entry.path,
      timestamp,
      timestamp,
    ),
  );
  await db.batch(statements);
}

export function providerFor(row: { kind: ProviderKind; path: string }, env: CoreApiEnv): StorageProvider | null {
  if (row.kind === "googleDrive") {
    if (!googleDriveConfigured(env)) return null;
    return new GoogleDriveStorage({
      oauth: {
        clientId: env.GOOGLE_CLIENT_ID!,
        clientSecret: env.GOOGLE_CLIENT_SECRET!,
        redirectUri: env.GOOGLE_REDIRECT_URI ?? "http://127.0.0.1/oauth/google/callback",
      },
      refreshToken: env.GOOGLE_REFRESH_TOKEN!,
      folderName: env.GOOGLE_DRIVE_FOLDER ?? (row.path || "Kinova"),
    });
  }
  if (row.kind === "r2") {
    if (!env.KINOVA_MEDIA) return null;
    return new R2Storage({ bucket: env.KINOVA_MEDIA, prefix: row.path || "kinova/" });
  }
  return null;
}

export function providerCapabilities(kind: ProviderKind): {
  test: boolean;
  quota: boolean;
  directUpload: boolean;
  supported: boolean;
} {
  return {
    test: kind === "googleDrive" || kind === "r2",
    quota: kind === "googleDrive",
    directUpload: false,
    supported: kind === "googleDrive" || kind === "r2",
  };
}

export function providerJson(row: ProviderRow) {
  const capabilities = providerCapabilities(row.kind);
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    status: row.status,
    isDefault: row.is_default === 1,
    path: row.path,
    error: row.error,
    lastCheckAt: row.last_check_at,
    capabilities,
  };
}

async function providerRow(db: D1Database, id: string): Promise<ProviderRow | null> {
  return queryFirst<ProviderRow>(
    db,
    `SELECT id, kind, name, status, is_default, path, error, last_check_at, created_at, updated_at
       FROM storage_providers WHERE id = ?`,
    id,
  );
}

async function requireProviderRow(ctx: RouteContext, id: string): Promise<ProviderRow> {
  const db = ctx.env.KINOVA_DB!;
  await ensureProviderCatalog(db, ctx.env);
  const row = await providerRow(db, id);
  if (!row) throw new ApiError(404, "provider_not_found", "The storage provider was not found.");
  return row;
}

function snapshotJson(snapshot: StorageSnapshot) {
  const limit = snapshot.quota.limitBytes;
  const usage = snapshot.quota.usageBytes;
  return {
    account: snapshot.account,
    quota: {
      limitBytes: limit,
      usageBytes: usage,
      remainingBytes: limit === null ? null : Math.max(0, limit - usage),
      usedPercent:
        limit === null || limit <= 0 ? null : Math.min(100, Math.round((usage / limit) * 1000) / 10),
    },
  };
}

function providerErrorCode(error: unknown): { code: string; message: string; status: number } {
  if (error instanceof StorageError) {
    const status =
      error.code === "not-configured"
        ? 503
        : error.code === "unauthorized" || error.code === "reconnect-required"
          ? 401
          : error.code === "not-found"
            ? 404
            : error.code === "rate-limited"
              ? 429
              : 502;
    return { code: error.code, message: error.message, status };
  }
  return { code: "provider-error", message: "The storage provider request failed.", status: 502 };
}

export async function listProviders(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  await ensureProviderCatalog(db, ctx.env);
  const rows = await queryAll<ProviderRow>(
    db,
    `SELECT id, kind, name, status, is_default, path, error, last_check_at, created_at, updated_at
       FROM storage_providers ORDER BY is_default DESC, name ASC`,
  );
  return success({ items: rows.map(providerJson) });
}

export async function testProvider(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  const row = await requireProviderRow(ctx, ctx.params["id"] ?? "");
  if (!providerCapabilities(row.kind).supported) {
    throw new ApiError(409, "unsupported", `${row.name} is not supported by this deployment yet.`);
  }
  const provider = providerFor(row, ctx.env);
  if (!provider) {
    await execute(
      db,
      "UPDATE storage_providers SET status = 'disconnected', error = ?, last_check_at = ?, updated_at = ? WHERE id = ?",
      "Provider credentials are not configured.",
      nowIso(ctx.now),
      nowIso(ctx.now),
      row.id,
    );
    throw new ApiError(
      503,
      "provider_not_configured",
      `${row.name} credentials are not configured for this deployment.`,
    );
  }
  try {
    const snapshot = await provider.snapshot();
    await execute(
      db,
      "UPDATE storage_providers SET status = 'connected', error = NULL, last_check_at = ?, updated_at = ? WHERE id = ?",
      nowIso(ctx.now),
      nowIso(ctx.now),
      row.id,
    );
    await appendAudit(
      db,
      {
        ...actorFor(auth),
        action: "storage.test",
        targetType: "storage_provider",
        targetId: row.id,
        result: "success",
        detail: { kind: row.kind },
      },
      ctx.now,
    );
    return success({ status: "connected", ...snapshotJson(snapshot) });
  } catch (error) {
    const mapped = providerErrorCode(error);
    await execute(
      db,
      "UPDATE storage_providers SET status = 'error', error = ?, last_check_at = ?, updated_at = ? WHERE id = ?",
      mapped.code,
      nowIso(ctx.now),
      nowIso(ctx.now),
      row.id,
    );
    await appendAudit(
      db,
      {
        ...actorFor(auth),
        action: "storage.test",
        targetType: "storage_provider",
        targetId: row.id,
        result: "failure",
        severity: "warning",
        detail: { kind: row.kind, code: mapped.code },
      },
      ctx.now,
    );
    throw new ApiError(mapped.status, mapped.code, mapped.message);
  }
}

export async function connectProvider(ctx: RouteContext): Promise<Response> {
  return testProvider(ctx);
}

export async function disconnectProvider(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  await requireReauth(ctx.request, ctx.env, auth, ctx.now);
  const row = await requireProviderRow(ctx, ctx.params["id"] ?? "");
  await execute(
    db,
    "UPDATE storage_providers SET status = 'disconnected', is_default = 0, error = NULL, updated_at = ? WHERE id = ?",
    nowIso(ctx.now),
    row.id,
  );
  if (row.is_default === 1) {
    const fallback = await queryFirst<{ id: string }>(
      db,
      `SELECT id FROM storage_providers
        WHERE status = 'connected' AND id <> ?
        ORDER BY CASE kind WHEN 'googleDrive' THEN 0 WHEN 'r2' THEN 1 ELSE 2 END
        LIMIT 1`,
      row.id,
    );
    if (fallback) {
      await execute(db, "UPDATE storage_providers SET is_default = 1 WHERE id = ?", fallback.id);
    }
  }
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "storage.disconnect",
      targetType: "storage_provider",
      targetId: row.id,
      result: "success",
      severity: "warning",
      detail: { kind: row.kind },
    },
    ctx.now,
  );
  return success({ disconnected: true });
}

export async function setDefaultProvider(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  const row = await requireProviderRow(ctx, ctx.params["id"] ?? "");
  if (row.status !== "connected") {
    throw new ApiError(409, "provider_not_connected", "Only a connected provider can be the default.");
  }
  await db.batch([
    statement(db, "UPDATE storage_providers SET is_default = 0 WHERE is_default = 1"),
    statement(
      db,
      "UPDATE storage_providers SET is_default = 1, updated_at = ? WHERE id = ?",
      nowIso(ctx.now),
      row.id,
    ),
  ]);
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "storage.default_change",
      targetType: "storage_provider",
      targetId: row.id,
      result: "success",
      severity: "warning",
      detail: { kind: row.kind },
    },
    ctx.now,
  );
  return success({ defaultProviderId: row.id });
}

export async function storageOverview(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  await ensureProviderCatalog(db, ctx.env);
  const rows = await queryAll<ProviderRow>(
    db,
    `SELECT id, kind, name, status, is_default, path, error, last_check_at, created_at, updated_at
       FROM storage_providers ORDER BY is_default DESC, name ASC`,
  );
  const defaultRow = rows.find((row) => row.is_default === 1) ?? null;
  return success({
    defaultProvider: defaultRow ? providerJson(defaultRow) : null,
    providers: rows.map(providerJson),
  });
}

export async function defaultProviderForAttachments(
  db: D1Database,
  env: CoreApiEnv,
): Promise<{ row: ProviderRow; provider: StorageProvider }> {
  await ensureProviderCatalog(db, env);
  const row = await queryFirst<ProviderRow>(
    db,
    `SELECT id, kind, name, status, is_default, path, error, last_check_at, created_at, updated_at
       FROM storage_providers WHERE is_default = 1 AND status = 'connected' LIMIT 1`,
  );
  if (!row) {
    throw new ApiError(
      503,
      "storage_not_configured",
      "No storage provider is connected. Connect Google Drive or R2 before uploading.",
    );
  }
  const provider = providerFor(row, env);
  if (!provider) {
    throw new ApiError(
      503,
      "storage_not_configured",
      "The default storage provider credentials are missing from this deployment.",
    );
  }
  return { row, provider };
}
