import { log } from "./logging.js";
import type { CoreApiEnv } from "./version.js";
import {
  GoogleDriveStorage,
  StorageError,
  summarizeQuota,
  type QuotaSummary,
  type StorageProvider,
  type StorageQuota,
} from "./storage/index.js";

export type FileKind = "image" | "video" | "audio" | "other";

export interface FileRecord {
  id: string;
  driveFileId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: FileKind;
  createdAt: string;
  deletedAt: string | null;
}

export interface FileRegistry {
  insert(record: FileRecord): Promise<void>;
  list(limit: number): Promise<FileRecord[]>;
  get(id: string): Promise<FileRecord | null>;
  markDeleted(id: string, deletedAt: string): Promise<void>;
}

interface FileRow {
  id: string;
  drive_file_id: string;
  name: string;
  mime_type: string;
  size_bytes: number;
  kind: string;
  created_at: string;
  deleted_at: string | null;
}

function rowToRecord(row: FileRow): FileRecord {
  return {
    id: row.id,
    driveFileId: row.drive_file_id,
    name: row.name,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    kind: isFileKind(row.kind) ? row.kind : "other",
    createdAt: row.created_at,
    deletedAt: row.deleted_at,
  };
}

function isFileKind(value: string): value is FileKind {
  return value === "image" || value === "video" || value === "audio" || value === "other";
}

export class D1FileRegistry implements FileRegistry {
  readonly #db: D1Database;

  constructor(db: D1Database) {
    this.#db = db;
  }

  async insert(record: FileRecord): Promise<void> {
    await this.#db
      .prepare(
        `INSERT INTO files (id, drive_file_id, name, mime_type, size_bytes, kind, created_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
      )
      .bind(
        record.id,
        record.driveFileId,
        record.name,
        record.mimeType,
        record.sizeBytes,
        record.kind,
        record.createdAt,
      )
      .run();
  }

  async list(limit: number): Promise<FileRecord[]> {
    const result = await this.#db
      .prepare(
        `SELECT id, drive_file_id, name, mime_type, size_bytes, kind, created_at, deleted_at
         FROM files WHERE deleted_at IS NULL
         ORDER BY created_at DESC, id DESC LIMIT ?`,
      )
      .bind(limit)
      .all<FileRow>();
    return (result.results ?? []).map(rowToRecord);
  }

  async get(id: string): Promise<FileRecord | null> {
    const row = await this.#db
      .prepare(
        `SELECT id, drive_file_id, name, mime_type, size_bytes, kind, created_at, deleted_at
         FROM files WHERE id = ?`,
      )
      .bind(id)
      .first<FileRow>();
    return row ? rowToRecord(row) : null;
  }

  async markDeleted(id: string, deletedAt: string): Promise<void> {
    await this.#db
      .prepare("UPDATE files SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL")
      .bind(deletedAt, id)
      .run();
  }
}

export interface FilesDeps {
  storageFactory?: (env: CoreApiEnv) => StorageProvider | null;
  registryFactory?: (env: CoreApiEnv) => FileRegistry | null;
  now?: () => Date;
}

const JSON_HEADERS: Record<string, string> = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
};

const DEFAULT_MAX_UPLOAD_BYTES = 250 * 1024 * 1024;
const DEFAULT_LIST_LIMIT = 50;
const MAX_LIST_LIMIT = 100;

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...JSON_HEADERS, ...headers },
  });
}

function methodNotAllowed(allow: string): Response {
  return json(405, { error: "method_not_allowed" }, { allow });
}

function storageFromEnv(env: CoreApiEnv): StorageProvider | null {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GOOGLE_REFRESH_TOKEN) {
    return null;
  }
  return new GoogleDriveStorage({
    oauth: {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      redirectUri: env.GOOGLE_REDIRECT_URI ?? "http://127.0.0.1/oauth/google/callback",
    },
    refreshToken: env.GOOGLE_REFRESH_TOKEN,
    folderName: env.GOOGLE_DRIVE_FOLDER ?? "Kinova",
  });
}

function registryFromEnv(env: CoreApiEnv): FileRegistry | null {
  return env.KINOVA_DB ? new D1FileRegistry(env.KINOVA_DB) : null;
}

function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const token = match?.[1]?.trim();
  return token ? token : null;
}

async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [digestA, digestB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const bytesA = new Uint8Array(digestA);
  const bytesB = new Uint8Array(digestB);
  let difference = 0;
  for (let index = 0; index < bytesA.length; index += 1) {
    difference |= (bytesA[index] ?? 0) ^ (bytesB[index] ?? 0);
  }
  return difference === 0;
}

function classify(mimeType: string): FileKind {
  const mime = mimeType.toLowerCase();
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "other";
}

function sanitizeMimeType(value: string | null): string {
  const base = (value ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (!base || base.length > 200 || /[\u0000-\u001f\u007f]/.test(base) || !base.includes("/")) {
    return "application/octet-stream";
  }
  return base;
}

function fileNameFromHeader(value: string | null): string | null {
  if (!value) return null;
  let name = value;
  try {
    name = decodeURIComponent(value);
  } catch {
    name = value;
  }
  name = name.trim();
  if (!name || name.length > 255) return null;
  if (/[/\\\u0000-\u001f]/.test(name)) return null;
  return name;
}

function contentDisposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

function maxUploadBytes(env: CoreApiEnv): number {
  const parsed = Number(env.KINOVA_MAX_UPLOAD_BYTES);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : DEFAULT_MAX_UPLOAD_BYTES;
}

function clampPercent(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(100, Math.max(1, Math.round(parsed)));
}

export type QuotaStatus = QuotaSummary;

export function buildQuotaStatus(env: CoreApiEnv, snapshot: { quota: StorageQuota }): QuotaStatus {
  return summarizeQuota(snapshot.quota, {
    warnPercent: clampPercent(env.KINOVA_QUOTA_WARN_PERCENT, 85),
    criticalPercent: clampPercent(env.KINOVA_QUOTA_CRITICAL_PERCENT, 95),
  });
}

function publicItem(record: FileRecord) {
  return {
    id: record.id,
    name: record.name,
    mimeType: record.mimeType,
    sizeBytes: record.sizeBytes,
    kind: record.kind,
    createdAt: record.createdAt,
  };
}

function failure(error: unknown): Response {
  if (error instanceof StorageError) {
    const status =
      error.code === "quota-exceeded"
        ? 507
        : error.code === "rate-limited"
          ? 429
          : error.code === "not-found"
            ? 404
            : error.code === "invalid-request"
              ? 400
              : error.code === "not-configured"
                ? 503
                : error.code === "unauthorized" || error.code === "reconnect-required"
                  ? 401
                  : 502;
    log(status >= 500 ? "error" : "warn", { event: "storage_error", code: error.code, status });
    const headers: Record<string, string> = {};
    if (error.retryAfterSeconds !== undefined) {
      headers["retry-after"] = String(error.retryAfterSeconds);
    }
    if (status === 401) headers["www-authenticate"] = "Bearer";
    return json(status, { error: error.code, message: error.message }, headers);
  }
  log("error", { event: "storage_internal_error" });
  return json(500, { error: "internal_error", message: "Unexpected storage failure." });
}

function databaseUnavailable(error: unknown): Response {
  log("error", { event: "files_database_error", detail: error instanceof Error ? error.name : "unknown" });
  return json(503, {
    error: "database_unavailable",
    message: "The file index database is not available. Check the deployment.",
  });
}

function storageUnavailable(): Response {
  return json(503, {
    error: "storage_not_configured",
    message: "Google Drive is not connected for this deployment.",
  });
}

async function storageStatus(env: CoreApiEnv, deps: FilesDeps): Promise<Response> {
  const storage = (deps.storageFactory ?? storageFromEnv)(env);
  if (!storage) return storageUnavailable();
  try {
    const snapshot = await storage.snapshot();
    const quota = buildQuotaStatus(env, snapshot);
    return json(200, {
      provider: storage.id,
      connected: true,
      account: snapshot.account,
      quota: {
        limitBytes: quota.limitBytes,
        usageBytes: quota.usageBytes,
        remainingBytes: quota.remainingBytes,
        usedPercent: quota.usedPercent,
      },
      warning: {
        level: quota.warningLevel,
        warnPercent: clampPercent(env.KINOVA_QUOTA_WARN_PERCENT, 85),
        criticalPercent: clampPercent(env.KINOVA_QUOTA_CRITICAL_PERCENT, 95),
      },
      folderId: snapshot.folderId,
    });
  } catch (error) {
    return failure(error);
  }
}

async function listFiles(url: URL, registry: FileRegistry): Promise<Response> {
  const requested = Number(url.searchParams.get("limit") ?? DEFAULT_LIST_LIMIT);
  const limit =
    Number.isFinite(requested) && requested > 0
      ? Math.min(MAX_LIST_LIMIT, Math.floor(requested))
      : DEFAULT_LIST_LIMIT;
  try {
    const records = await registry.list(limit);
    return json(200, { items: records.map(publicItem) });
  } catch (error) {
    return databaseUnavailable(error);
  }
}

async function uploadFile(
  request: Request,
  env: CoreApiEnv,
  registry: FileRegistry,
  deps: FilesDeps,
): Promise<Response> {
  const name = fileNameFromHeader(request.headers.get("x-kinova-file-name"));
  if (!name) {
    return json(400, {
      error: "invalid_file_name",
      message: "Provide a file name in the x-kinova-file-name header (1-255 characters, no path separators).",
    });
  }
  const lengthHeader = request.headers.get("content-length");
  if (!lengthHeader) {
    return json(411, {
      error: "length_required",
      message: "Uploads must declare a Content-Length header.",
    });
  }
  const sizeBytes = Number(lengthHeader);
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return json(400, { error: "invalid_file_size", message: "The declared file size must be positive." });
  }
  const limit = maxUploadBytes(env);
  if (sizeBytes > limit) {
    return json(413, {
      error: "file_too_large",
      message: `Files are limited to ${limit} bytes.`,
    });
  }
  if (!request.body) {
    return json(400, { error: "missing_body", message: "The upload request has no body." });
  }

  const storage = (deps.storageFactory ?? storageFromEnv)(env);
  if (!storage) return storageUnavailable();

  const mimeType = sanitizeMimeType(request.headers.get("content-type"));
  let stored;
  try {
    stored = await storage.upload({ name, mimeType, sizeBytes, content: request.body });
  } catch (error) {
    return failure(error);
  }

  const now = deps.now ?? (() => new Date());
  const record: FileRecord = {
    id: crypto.randomUUID(),
    driveFileId: stored.id,
    name: stored.name,
    mimeType: stored.mimeType,
    sizeBytes: stored.sizeBytes,
    kind: classify(stored.mimeType),
    createdAt: now().toISOString(),
    deletedAt: null,
  };
  try {
    await registry.insert(record);
  } catch (error) {
    try {
      await storage.delete(stored.id);
    } catch {
      log("error", { event: "files_upload_rollback_failed" });
    }
    return databaseUnavailable(error);
  }
  log("info", { event: "file_uploaded", kind: record.kind, sizeBytes: record.sizeBytes });
  return json(201, { item: publicItem(record) });
}

async function downloadFile(
  id: string,
  registry: FileRegistry,
  deps: FilesDeps,
  env: CoreApiEnv,
): Promise<Response> {
  let record: FileRecord | null;
  try {
    record = await registry.get(id);
  } catch (error) {
    return databaseUnavailable(error);
  }
  if (!record || record.deletedAt) {
    return json(404, { error: "not_found", message: "The file does not exist." });
  }
  const storage = (deps.storageFactory ?? storageFromEnv)(env);
  if (!storage) return storageUnavailable();
  try {
    const result = await storage.download(record.driveFileId);
    const headers: Record<string, string> = {
      "content-type": record.mimeType,
      "content-disposition": contentDisposition(record.name),
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    };
    const size = result.sizeBytes ?? record.sizeBytes;
    if (size >= 0) headers["content-length"] = String(size);
    return new Response(result.body, { status: 200, headers });
  } catch (error) {
    return failure(error);
  }
}

async function deleteFile(
  id: string,
  registry: FileRegistry,
  deps: FilesDeps,
  env: CoreApiEnv,
): Promise<Response> {
  let record: FileRecord | null;
  try {
    record = await registry.get(id);
  } catch (error) {
    return databaseUnavailable(error);
  }
  if (!record || record.deletedAt) {
    return json(404, { error: "not_found", message: "The file does not exist." });
  }
  const storage = (deps.storageFactory ?? storageFromEnv)(env);
  if (!storage) return storageUnavailable();
  try {
    await storage.delete(record.driveFileId);
  } catch (error) {
    return failure(error);
  }
  const now = deps.now ?? (() => new Date());
  try {
    await registry.markDeleted(record.id, now().toISOString());
  } catch (error) {
    return databaseUnavailable(error);
  }
  log("info", { event: "file_deleted", kind: record.kind });
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}

const FILE_PATH = /^\/files(?:\/([^/]+))?$/;

export async function handleFilesRequest(
  request: Request,
  env: CoreApiEnv,
  url: URL,
  deps: FilesDeps = {},
): Promise<Response | null> {
  const isStatus = url.pathname === "/storage/status";
  const fileMatch = FILE_PATH.exec(url.pathname);
  if (!isStatus && !fileMatch) return null;

  const token = bearerToken(request);
  if (
    !env.KINOVA_ADMIN_TOKEN ||
    !token ||
    !(await constantTimeEqual(token, env.KINOVA_ADMIN_TOKEN))
  ) {
    return json(
      401,
      { error: "unauthorized", message: "A valid administrator token is required." },
      { "www-authenticate": "Bearer" },
    );
  }

  if (isStatus) {
    if (request.method !== "GET") return methodNotAllowed("GET");
    return storageStatus(env, deps);
  }

  const rawId = fileMatch?.[1];
  let id: string | undefined;
  if (rawId !== undefined) {
    try {
      id = decodeURIComponent(rawId);
    } catch {
      return json(400, { error: "invalid_file_id", message: "The file identifier is malformed." });
    }
  }

  const registry = (deps.registryFactory ?? registryFromEnv)(env);
  if (!registry) {
    return json(503, {
      error: "database_not_configured",
      message: "The file index database is not configured for this deployment.",
    });
  }

  if (id === undefined) {
    if (request.method === "GET") return listFiles(url, registry);
    if (request.method === "POST") return uploadFile(request, env, registry, deps);
    return methodNotAllowed("GET, POST");
  }

  if (request.method === "GET") return downloadFile(id, registry, deps, env);
  if (request.method === "DELETE") return deleteFile(id, registry, deps, env);
  return methodNotAllowed("GET, DELETE");
}
