import { appendAudit } from "../audit.js";
import {
  requireActiveMember,
  requireAdmin,
  requireAuth,
  requireDevice,
  requireReauth,
} from "../auth.js";
import { batch, execute, newId, queryAll, queryFirst, statement } from "../db.js";
import {
  ApiError,
  clientIp,
  nowIso,
  pagination,
  readJsonBody,
  requireString,
  sha256Hex,
  success,
} from "../http.js";
import { readEncryptionMode, readSetting } from "../settings-catalog.js";
import type { RouteContext } from "../router.js";
import { actorFor } from "./auth.js";
import {
  defaultProviderForAttachments,
  providerFor,
  type ProviderRow,
} from "../storage-providers.js";
import { StorageError, type StorageProvider } from "../../storage/index.js";
import type { EncryptionMode } from "../types.js";

type AttachmentKind = "image" | "video" | "audio" | "document" | "archive" | "other";
type AttachmentStatus = "pending" | "stored" | "archived" | "orphan" | "deleted";

interface AttachmentRow {
  id: string;
  message_id: string | null;
  conversation_id: string | null;
  uploaded_by_member_id: string;
  name: string;
  mime_type: string;
  size_bytes: number;
  kind: AttachmentKind;
  provider_id: string | null;
  storage_key: string | null;
  encryption_mode: EncryptionMode;
  checksum_sha256: string | null;
  checksum_source: "server" | "client" | "none";
  status: AttachmentStatus;
  created_at: string;
  stored_at: string | null;
  deleted_at: string | null;
}

const ATTACHMENT_SELECT = `
  SELECT a.id, a.message_id, a.conversation_id, a.uploaded_by_member_id, a.name, a.mime_type,
         a.size_bytes, a.kind, a.provider_id, a.storage_key, a.encryption_mode,
         a.checksum_sha256, a.checksum_source, a.status, a.created_at, a.stored_at, a.deleted_at
    FROM attachments a`;

const STATUSES: AttachmentStatus[] = ["pending", "stored", "archived", "orphan", "deleted"];
const ALLOWED_MIME = [
  "image/",
  "video/",
  "audio/",
  "application/pdf",
  "application/zip",
  "application/x-zip-compressed",
  "application/json",
  "application/octet-stream",
  "text/",
  "application/msword",
  "application/vnd.openxmlformats-officedocument",
  "application/vnd.oasis.opendocument",
];

const CHECKSUM_PATTERN = /^[a-f0-9]{64}$/i;
const BUFFERED_CHECKSUM_LIMIT = 8 * 1024 * 1024;
const MIGRATION_BUFFER_LIMIT = 20 * 1024 * 1024;

function sanitizeName(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new ApiError(400, "validation_error", "name is required.", { field: "name" });
  }
  const name = raw.trim();
  if (!name || name.length > 255 || /[/\\\u0000-\u001f]/.test(name)) {
    throw new ApiError(400, "invalid_file_name", "Use a 1-255 character file name without path separators.", {
      field: "name",
    });
  }
  return name;
}

function sanitizeMime(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new ApiError(400, "validation_error", "mimeType is required.", { field: "mimeType" });
  }
  const mime = raw.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!mime || mime.length > 200 || !mime.includes("/") || /[\u0000-\u001f\u007f]/.test(mime)) {
    throw new ApiError(400, "invalid_mime_type", "A valid MIME type is required.", { field: "mimeType" });
  }
  if (!ALLOWED_MIME.some((prefix) => mime.startsWith(prefix))) {
    throw new ApiError(415, "mime_not_allowed", `Files of type ${mime} are not allowed.`, {
      field: "mimeType",
    });
  }
  return mime;
}

function classify(mime: string): AttachmentKind {
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (
    mime.startsWith("text/") ||
    mime.includes("pdf") ||
    mime.includes("word") ||
    mime.includes("document") ||
    mime.includes("sheet") ||
    mime.includes("presentation")
  ) {
    return "document";
  }
  if (mime.includes("zip") || mime.includes("tar") || mime.includes("rar") || mime.includes("7z")) {
    return "archive";
  }
  return "other";
}

function attachmentJson(row: AttachmentRow, envelope?: { wrappedKey: string; alg: string } | null) {
  return {
    id: row.id,
    messageId: row.message_id,
    conversationId: row.conversation_id,
    uploadedByMemberId: row.uploaded_by_member_id,
    name: row.name,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    kind: row.kind,
    encryptionMode: row.encryption_mode,
    status: row.status,
    checksum: row.checksum_sha256
      ? { value: row.checksum_sha256, source: row.checksum_source }
      : { value: null, source: row.checksum_source },
    createdAt: row.created_at,
    storedAt: row.stored_at,
    ...(envelope ? { envelope } : {}),
  };
}

function contentDisposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

async function conversationMembership(
  db: D1Database,
  conversationId: string,
  memberId: string,
): Promise<boolean> {
  const row = await queryFirst<{ role: string }>(
    db,
    "SELECT role FROM conversation_members WHERE conversation_id = ? AND member_id = ? AND left_at IS NULL",
    conversationId,
    memberId,
  );
  return Boolean(row);
}

async function attachmentRow(db: D1Database, id: string): Promise<AttachmentRow | null> {
  return queryFirst<AttachmentRow>(db, `${ATTACHMENT_SELECT} WHERE a.id = ?`, id);
}

async function assertCanView(
  db: D1Database,
  row: AttachmentRow,
  memberId: string,
): Promise<void> {
  if (row.uploaded_by_member_id === memberId) return;
  if (row.conversation_id && (await conversationMembership(db, row.conversation_id, memberId))) return;
  throw new ApiError(403, "forbidden", "You do not have access to this attachment.");
}

async function providerRowById(db: D1Database, id: string): Promise<ProviderRow | null> {
  return queryFirst<ProviderRow>(
    db,
    `SELECT id, kind, name, status, is_default, path, error, last_check_at, created_at, updated_at
       FROM storage_providers WHERE id = ?`,
    id,
  );
}

function storageFailure(error: unknown): ApiError {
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
    return new ApiError(status, error.code, error.message);
  }
  return new ApiError(502, "provider_error", "The storage provider request failed.");
}

function streamHeaders(mimeType: string, name: string): Record<string, string> {
  return {
    "content-type": mimeType,
    "content-disposition": contentDisposition(name),
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; sandbox",
  };
}

interface EnvelopeInput {
  recipientType: "device" | "admin_key";
  recipientId: string;
  wrappedKey: string;
  alg: string;
}

function parseEnvelopes(body: Record<string, unknown>): EnvelopeInput[] {
  const raw = body["envelopes"];
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new ApiError(400, "validation_error", "envelopes must be a non-empty array.");
  }
  return raw.map((value, index) => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new ApiError(400, "validation_error", `envelopes[${index}] must be an object.`);
    }
    const record = value as Record<string, unknown>;
    if (record["recipientType"] !== "device" && record["recipientType"] !== "admin_key") {
      throw new ApiError(400, "validation_error", `envelopes[${index}].recipientType is invalid.`);
    }
    const recipientId = record["recipientId"];
    const wrappedKey = record["wrappedKey"];
    const alg = record["alg"];
    if (typeof recipientId !== "string" || recipientId.length < 8 || recipientId.length > 128) {
      throw new ApiError(400, "validation_error", `envelopes[${index}].recipientId is invalid.`);
    }
    if (typeof wrappedKey !== "string" || wrappedKey.length < 16 || wrappedKey.length > 16_384) {
      throw new ApiError(400, "validation_error", `envelopes[${index}].wrappedKey is invalid.`);
    }
    if (typeof alg !== "string" || alg.length < 3 || alg.length > 30) {
      throw new ApiError(400, "validation_error", `envelopes[${index}].alg is invalid.`);
    }
    return {
      recipientType: record["recipientType"],
      recipientId,
      wrappedKey,
      alg,
    };
  });
}

async function validateCoverage(
  db: D1Database,
  mode: EncryptionMode,
  conversationId: string,
  envelopes: EnvelopeInput[],
): Promise<void> {
  const activeDevices = await queryAll<{ id: string }>(
    db,
    `SELECT d.id FROM devices d
       JOIN conversation_members cm ON cm.member_id = d.member_id AND cm.left_at IS NULL
      WHERE cm.conversation_id = ? AND d.status = 'active'`,
    conversationId,
  );
  const deviceEnvelopes = envelopes.filter((entry) => entry.recipientType === "device");
  const adminEnvelopes = envelopes.filter((entry) => entry.recipientType === "admin_key");
  if (mode === "e2ee" && adminEnvelopes.length > 0) {
    throw new ApiError(400, "e2ee_admin_envelope_forbidden", "E2EE files must not contain an administrator envelope.");
  }
  const deviceIds = new Set(deviceEnvelopes.map((entry) => entry.recipientId));
  if (deviceIds.size !== deviceEnvelopes.length) {
    throw new ApiError(400, "validation_error", "Duplicate device envelopes are not allowed.");
  }
  const expected = new Set(activeDevices.map((row) => row.id));
  if (deviceIds.size !== expected.size || [...expected].some((id) => !deviceIds.has(id))) {
    throw new ApiError(
      400,
      "envelope_coverage",
      "Envelopes must cover exactly the active devices of all conversation members.",
    );
  }
  if (mode === "managed") {
    const adminKeys = await queryAll<{ id: string }>(db, "SELECT id FROM admin_key_versions WHERE status = 'active'");
    if (adminKeys.length === 0) {
      throw new ApiError(409, "admin_key_missing", "Managed encryption requires an active administrator key.");
    }
    const adminIds = new Set(adminEnvelopes.map((entry) => entry.recipientId));
    if (adminIds.size !== adminEnvelopes.length) {
      throw new ApiError(400, "validation_error", "Duplicate administrator envelopes are not allowed.");
    }
    if (adminIds.size !== adminKeys.length || adminKeys.some((row) => !adminIds.has(row.id))) {
      throw new ApiError(
        400,
        "admin_envelope_coverage",
        "Administrator envelopes must cover every active administrator key version.",
      );
    }
  }
}

function maxUploadBytes(env: CoreApiEnvLike, settingMb: number): number {
  const envLimit = Number(env.KINOVA_MAX_UPLOAD_BYTES);
  const fromEnv = Number.isFinite(envLimit) && envLimit > 0 ? Math.floor(envLimit) : 250 * 1024 * 1024;
  const fromSetting = Math.max(1, settingMb) * 1024 * 1024;
  return Math.min(fromEnv, fromSetting);
}

type CoreApiEnvLike = RouteContext["env"];

export async function authorizeUpload(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const member = requireActiveMember(auth);
  const device = await requireDevice(ctx.request, ctx.env, auth, ctx.now);
  const body = await readJsonBody(ctx.request);
  const conversationId =
    typeof body["conversationId"] === "string" ? body["conversationId"] : null;
  if (!conversationId) {
    throw new ApiError(400, "validation_error", "conversationId is required.", { field: "conversationId" });
  }
  if (!(await conversationMembership(db, conversationId, member.id))) {
    throw new ApiError(403, "forbidden", "You are not a member of this conversation.");
  }
  const name = sanitizeName(body["name"]);
  const mimeType = sanitizeMime(body["mimeType"]);
  const sizeRaw = body["sizeBytes"];
  if (!Number.isInteger(sizeRaw) || (sizeRaw as number) <= 0) {
    throw new ApiError(400, "validation_error", "sizeBytes must be a positive integer.", { field: "sizeBytes" });
  }
  const sizeBytes = sizeRaw as number;
  const settingMb = Number(await readSetting(db, "files.maxUploadMb"));
  const limit = maxUploadBytes(ctx.env, Number.isFinite(settingMb) ? settingMb : 250);
  if (sizeBytes > limit) {
    throw new ApiError(413, "file_too_large", `Attachments are limited to ${limit} bytes.`);
  }
  const mode = await readEncryptionMode(db);
  const requestedMode = body["encryptionMode"];
  if (requestedMode !== undefined && requestedMode !== mode) {
    throw new ApiError(400, "encryption_mode_mismatch", `New files must use the current encryption mode (${mode}).`);
  }
  let checksum: string | null = null;
  if (body["checksumSha256"] !== undefined) {
    const raw = body["checksumSha256"];
    if (typeof raw !== "string" || !CHECKSUM_PATTERN.test(raw)) {
      throw new ApiError(400, "validation_error", "checksumSha256 must be a hex SHA-256 digest.", {
        field: "checksumSha256",
      });
    }
    checksum = raw.toLowerCase();
  }
  const { row: provider } = await defaultProviderForAttachments(db, ctx.env);
  const id = newId();
  const timestamp = nowIso(ctx.now);
  await execute(
    db,
    `INSERT INTO attachments
       (id, message_id, conversation_id, uploaded_by_member_id, name, mime_type, size_bytes, kind,
        provider_id, storage_key, encryption_mode, checksum_sha256, checksum_source, status, created_at, stored_at, deleted_at)
     VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'none', 'pending', ?, NULL, NULL)`,
    id,
    conversationId,
    member.id,
    name,
    mimeType,
    sizeBytes,
    classify(mimeType),
    provider.id,
    mode,
    checksum,
    timestamp,
  );
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "attachment.authorize",
      targetType: "attachment",
      targetId: id,
      result: "success",
      detail: { conversationId, sizeBytes, mimeType, encryptionMode: mode, providerId: provider.id, deviceId: device.id },
    },
    ctx.now,
  );
  const graceHours = Number(await readSetting(db, "cleanup.orphanAgeHours"));
  const grace = Number.isFinite(graceHours) ? graceHours : 24;
  const chunkMb = Number(await readSetting(db, "transfer.chunkSizeMb"));
  return success(
    {
      attachmentId: id,
      encryptionMode: mode,
      provider: { id: provider.id, name: provider.name, kind: provider.kind },
      upload: {
        method: "worker",
        path: `/api/v1/attachments/${id}/content`,
        headers: ["authorization", "x-kinova-device", "content-length"],
        maxBytes: limit,
      },
      chunkSizeMb: Number.isFinite(chunkMb) ? chunkMb : 8,
      expiresAt: new Date(ctx.now().getTime() + grace * 3_600_000).toISOString(),
    },
    undefined,
    201,
  );
}

export async function uploadContent(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const member = requireActiveMember(auth);
  const device = await requireDevice(ctx.request, ctx.env, auth, ctx.now);
  const id = ctx.params["id"] ?? "";
  const row = await attachmentRow(db, id);
  if (!row) throw new ApiError(404, "not_found", "The attachment was not found.");
  if (row.uploaded_by_member_id !== member.id) {
    throw new ApiError(403, "forbidden", "Only the uploader can send the file content.");
  }
  if (row.status !== "pending") {
    throw new ApiError(409, "already_uploaded", "This attachment already has content.");
  }
  const lengthHeader = ctx.request.headers.get("content-length");
  if (!lengthHeader) {
    throw new ApiError(411, "length_required", "Uploads must declare a Content-Length header.");
  }
  const length = Number(lengthHeader);
  if (!Number.isInteger(length) || length !== Number(row.size_bytes)) {
    throw new ApiError(400, "size_mismatch", "Content-Length must equal the authorized sizeBytes.");
  }
  if (!ctx.request.body) {
    throw new ApiError(400, "missing_body", "The upload request has no body.");
  }
  const providerRow = row.provider_id ? await providerRowById(db, row.provider_id) : null;
  if (!providerRow) {
    throw new ApiError(503, "storage_not_configured", "The attachment provider record is missing.");
  }
  const provider = providerFor(providerRow, ctx.env);
  if (!provider) {
    throw new ApiError(503, "storage_not_configured", "The provider credentials are not configured.");
  }
  const clientChecksumHeader = ctx.request.headers.get("x-kinova-checksum");
  if (clientChecksumHeader && !CHECKSUM_PATTERN.test(clientChecksumHeader)) {
    throw new ApiError(400, "invalid_checksum", "x-kinova-checksum must be a hex SHA-256 digest.");
  }

  let content: ReadableStream<Uint8Array> | Uint8Array = ctx.request.body;
  let checksum: string | null = null;
  let checksumSource: "server" | "client" | "none" = "none";
  if (length <= BUFFERED_CHECKSUM_LIMIT) {
    const bytes = new Uint8Array(await ctx.request.arrayBuffer());
    checksum = await sha256Hex(bytes);
    checksumSource = "server";
    if (clientChecksumHeader && clientChecksumHeader.toLowerCase() !== checksum) {
      throw new ApiError(400, "checksum_mismatch", "The uploaded bytes do not match the declared checksum.");
    }
    content = bytes;
  } else if (clientChecksumHeader) {
    checksum = clientChecksumHeader.toLowerCase();
    checksumSource = "client";
  }

  let stored;
  try {
    stored = await provider.upload({
      name: row.name,
      mimeType: row.mime_type,
      sizeBytes: length,
      content,
    });
  } catch (error) {
    throw storageFailure(error);
  }
  if (stored.sizeBytes !== length) {
    try {
      await provider.delete(stored.id);
    } catch {
      // best effort
    }
    throw new ApiError(502, "provider_size_mismatch", "The provider reported a different stored size.");
  }

  const timestamp = nowIso(ctx.now);
  await batch(db, [
    statement(
      db,
      `UPDATE attachments SET storage_key = ?, status = 'stored', stored_at = ?,
         checksum_sha256 = COALESCE(?, checksum_sha256),
         checksum_source = CASE WHEN ? = 'none' THEN checksum_source ELSE ? END
       WHERE id = ? AND status = 'pending'`,
      stored.id,
      timestamp,
      checksum,
      checksumSource,
      checksumSource,
      id,
    ),
    statement(
      db,
      `INSERT INTO storage_objects (id, attachment_id, provider_id, object_key, size_bytes, checksum, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      newId(),
      id,
      providerRow.id,
      stored.id,
      length,
      checksum,
      timestamp,
    ),
  ]);
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "attachment.upload",
      targetType: "attachment",
      targetId: id,
      result: "success",
      detail: { sizeBytes: length, providerId: providerRow.id, checksumSource, deviceId: device.id },
    },
    ctx.now,
  );
  return success({ attachmentId: id, status: "stored", sizeBytes: length, checksum, checksumSource });
}

export async function listAttachments(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const member = requireActiveMember(auth);
  const page = pagination(ctx.url, 50, 100);
  const conversationId = ctx.url.searchParams.get("conversationId");
  const status = ctx.url.searchParams.get("status");
  if (status && !STATUSES.includes(status as AttachmentStatus)) {
    throw new ApiError(400, "validation_error", "Unknown status filter.");
  }
  const conditions: string[] = ["a.status <> 'deleted'"];
  const params: (string | number)[] = [];
  if (conversationId) {
    if (!(await conversationMembership(db, conversationId, member.id))) {
      throw new ApiError(403, "forbidden", "You are not a member of this conversation.");
    }
    conditions.push("a.conversation_id = ?");
    params.push(conversationId);
  } else if (auth.admin) {
    // Administrators may list all live attachment metadata.
  } else {
    conditions.push("a.uploaded_by_member_id = ?");
    params.push(member.id);
  }
  if (status) {
    conditions.push("a.status = ?");
    params.push(status);
  }
  const total = await queryFirst<{ total: number }>(
    db,
    `SELECT COUNT(*) AS total FROM attachments a WHERE ${conditions.join(" AND ")}`,
    ...params,
  );
  const rows = await queryAll<AttachmentRow>(
    db,
    `${ATTACHMENT_SELECT} WHERE ${conditions.join(" AND ")}
      ORDER BY a.created_at DESC LIMIT ? OFFSET ?`,
    ...params,
    page.pageSize,
    page.offset,
  );
  return success(
    { items: rows.map((row) => attachmentJson(row)) },
    { page: page.page, pageSize: page.pageSize, total: Number(total?.total ?? 0) },
  );
}

export async function getAttachment(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const member = requireActiveMember(auth);
  const row = await attachmentRow(db, ctx.params["id"] ?? "");
  if (!row || row.status === "deleted") throw new ApiError(404, "not_found", "The attachment was not found.");
  await assertCanView(db, row, member.id);
  const deviceId = ctx.request.headers.get("x-kinova-device")?.trim() ?? null;
  let envelope: { wrappedKey: string; alg: string } | null = null;
  if (deviceId && row.encryption_mode) {
    const device = await queryFirst<{ id: string; member_id: string; status: string }>(
      db,
      "SELECT id, member_id, status FROM devices WHERE id = ?",
      deviceId,
    );
    if (!device || device.member_id !== member.id || device.status !== "active") {
      throw new ApiError(403, "device_revoked", "This device cannot access the attachment.");
    }
    const envelopeRow = await queryFirst<{ wrapped_key: string; alg: string }>(
      db,
      `SELECT wrapped_key, alg FROM attachment_key_envelopes
        WHERE attachment_id = ? AND recipient_type = 'device' AND recipient_id = ?`,
      row.id,
      deviceId,
    );
    if (envelopeRow) envelope = { wrappedKey: envelopeRow.wrapped_key, alg: envelopeRow.alg };
  }
  return success(attachmentJson(row, envelope));
}

export async function downloadAttachment(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const member = requireActiveMember(auth);
  const row = await attachmentRow(db, ctx.params["id"] ?? "");
  if (!row || row.status === "deleted") throw new ApiError(404, "not_found", "The attachment was not found.");
  await assertCanView(db, row, member.id);
  if (row.status !== "stored" && row.status !== "archived") {
    throw new ApiError(409, "not_stored", "The attachment has no stored content yet.");
  }
  if (!row.storage_key || !row.provider_id) {
    throw new ApiError(409, "not_stored", "The attachment has no stored content.");
  }
  const providerRow = await providerRowById(db, row.provider_id);
  if (!providerRow) throw new ApiError(503, "storage_not_configured", "The provider record is missing.");
  const provider = providerFor(providerRow, ctx.env);
  if (!provider) throw new ApiError(503, "storage_not_configured", "The provider credentials are missing.");
  let result;
  try {
    result = await provider.download(row.storage_key);
  } catch (error) {
    throw storageFailure(error);
  }
  const headers = streamHeaders(row.mime_type, row.name);
  headers["content-length"] = String(row.size_bytes);
  return new Response(result.body, { status: 200, headers });
}

export async function submitAttachmentKeys(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const member = requireActiveMember(auth);
  const device = await requireDevice(ctx.request, ctx.env, auth, ctx.now);
  const id = ctx.params["id"] ?? "";
  const row = await attachmentRow(db, id);
  if (!row) throw new ApiError(404, "not_found", "The attachment was not found.");
  if (row.uploaded_by_member_id !== member.id) {
    throw new ApiError(403, "forbidden", "Only the uploader can register attachment key envelopes.");
  }
  if (row.status === "deleted") throw new ApiError(409, "deleted", "The attachment was deleted.");
  if (!row.conversation_id) throw new ApiError(409, "not_in_conversation", "The attachment is not bound to a conversation.");
  const body = await readJsonBody(ctx.request);
  const envelopes = parseEnvelopes(body);
  await validateCoverage(db, row.encryption_mode, row.conversation_id, envelopes);
  const timestamp = nowIso(ctx.now);
  await batch(db, [
    statement(db, "DELETE FROM attachment_key_envelopes WHERE attachment_id = ?", id),
    ...envelopes.map((envelope) =>
      statement(
        db,
        `INSERT INTO attachment_key_envelopes
           (id, attachment_id, recipient_type, recipient_id, wrapped_key, alg, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        newId(),
        id,
        envelope.recipientType,
        envelope.recipientId,
        envelope.wrappedKey,
        envelope.alg,
        timestamp,
      ),
    ),
  ]);
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "attachment.keys",
      targetType: "attachment",
      targetId: id,
      result: "success",
      detail: { count: envelopes.length, deviceId: device.id, encryptionMode: row.encryption_mode },
    },
    ctx.now,
  );
  return success({ registered: envelopes.length });
}

export async function attachToMessage(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const member = requireActiveMember(auth);
  const id = ctx.params["id"] ?? "";
  const row = await attachmentRow(db, id);
  if (!row || row.status === "deleted") throw new ApiError(404, "not_found", "The attachment was not found.");
  if (row.uploaded_by_member_id !== member.id) {
    throw new ApiError(403, "forbidden", "Only the uploader can attach this file.");
  }
  if (row.status !== "stored") {
    throw new ApiError(409, "not_stored", "Upload the file content before attaching it.");
  }
  const body = await readJsonBody(ctx.request);
  const messageId = requireString(body, "messageId", { minLength: 8, maxLength: 128 });
  const message = await queryFirst<{ id: string; conversation_id: string; encryption_mode: EncryptionMode; sender_member_id: string }>(
    db,
    "SELECT id, conversation_id, encryption_mode, sender_member_id FROM messages WHERE id = ? AND deleted_at IS NULL",
    messageId,
  );
  if (!message) throw new ApiError(404, "not_found", "The message was not found.");
  if (message.sender_member_id !== member.id) {
    throw new ApiError(403, "forbidden", "Attachments can only be bound to your own messages.");
  }
  if (!row.conversation_id || message.conversation_id !== row.conversation_id) {
    throw new ApiError(400, "conversation_mismatch", "The attachment belongs to a different conversation.");
  }
  if (message.encryption_mode !== row.encryption_mode) {
    throw new ApiError(409, "encryption_mode_mismatch", "The attachment and message encryption modes differ.");
  }
  const envelopeCount = await queryFirst<{ total: number }>(
    db,
    "SELECT COUNT(*) AS total FROM attachment_key_envelopes WHERE attachment_id = ?",
    id,
  );
  if (Number(envelopeCount?.total ?? 0) === 0) {
    throw new ApiError(409, "keys_required", "Register attachment key envelopes before attaching the file.");
  }
  if (row.message_id && row.message_id !== messageId) {
    throw new ApiError(409, "already_attached", "The attachment is already bound to another message.");
  }
  await execute(db, "UPDATE attachments SET message_id = ? WHERE id = ?", messageId, id);
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "attachment.attach",
      targetType: "attachment",
      targetId: id,
      result: "success",
      detail: { messageId },
    },
    ctx.now,
  );
  return success({ attached: true, messageId });
}

export async function changeAttachmentStatus(
  ctx: RouteContext,
  next: "archived" | "stored",
): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const member = requireActiveMember(auth);
  const id = ctx.params["id"] ?? "";
  const row = await attachmentRow(db, id);
  if (!row || row.status === "deleted") throw new ApiError(404, "not_found", "The attachment was not found.");
  const isAdmin = Boolean(auth.admin);
  if (row.uploaded_by_member_id !== member.id && !isAdmin) {
    throw new ApiError(403, "forbidden", "Only the uploader or an administrator can change this attachment.");
  }
  const allowed: Record<"archived" | "stored", AttachmentStatus[]> = {
    archived: ["stored"],
    stored: ["archived"],
  };
  if (!allowed[next].includes(row.status)) {
    throw new ApiError(409, "invalid_transition", `Cannot change a ${row.status} attachment to ${next}.`);
  }
  await execute(db, "UPDATE attachments SET status = ? WHERE id = ?", next, id);
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: next === "archived" ? "attachment.archive" : "attachment.restore",
      targetType: "attachment",
      targetId: id,
      result: "success",
      detail: { from: row.status, to: next },
    },
    ctx.now,
  );
  return success({ status: next });
}

export async function archiveAttachment(ctx: RouteContext): Promise<Response> {
  return changeAttachmentStatus(ctx, "archived");
}

export async function restoreAttachment(ctx: RouteContext): Promise<Response> {
  return changeAttachmentStatus(ctx, "stored");
}

export async function deleteAttachment(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const member = requireActiveMember(auth);
  const id = ctx.params["id"] ?? "";
  const row = await attachmentRow(db, id);
  if (!row || row.status === "deleted") throw new ApiError(404, "not_found", "The attachment was not found.");
  if (row.uploaded_by_member_id !== member.id && !auth.admin) {
    throw new ApiError(403, "forbidden", "Only the uploader or an administrator can delete this attachment.");
  }
  if (row.storage_key && row.provider_id) {
    const providerRow = await providerRowById(db, row.provider_id);
    const provider = providerRow ? providerFor(providerRow, ctx.env) : null;
    if (provider) {
      try {
        await provider.delete(row.storage_key);
      } catch (error) {
        if (!(error instanceof StorageError) || error.code !== "not-found") {
          throw storageFailure(error);
        }
      }
    }
  }
  await execute(
    db,
    "UPDATE attachments SET status = 'deleted', deleted_at = ? WHERE id = ?",
    nowIso(ctx.now),
    id,
  );
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "attachment.delete",
      targetType: "attachment",
      targetId: id,
      result: "success",
      severity: "warning",
      detail: { name: row.name },
    },
    ctx.now,
  );
  return success({ deleted: true });
}

export async function listOrphans(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  const graceHours = Number(await readSetting(db, "cleanup.orphanAgeHours"));
  const grace = Number.isFinite(graceHours) ? graceHours : 24;
  const cutoff = new Date(ctx.now().getTime() - grace * 3_600_000).toISOString();
  const rows = await queryAll<AttachmentRow>(
    db,
    `${ATTACHMENT_SELECT}
      WHERE a.status = 'orphan' OR (a.status = 'pending' AND a.created_at < ?)
      ORDER BY a.created_at ASC LIMIT 200`,
    cutoff,
  );
  return success({ items: rows.map((row) => attachmentJson(row)) });
}

export async function cleanupOrphans(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  let removeBytes = false;
  if ((ctx.request.headers.get("content-type") ?? "").includes("application/json")) {
    const body = await readJsonBody(ctx.request);
    removeBytes = body["delete"] === true;
  }
  const graceHours = Number(await readSetting(db, "cleanup.orphanAgeHours"));
  const grace = Number.isFinite(graceHours) ? graceHours : 24;
  const cutoff = new Date(ctx.now().getTime() - grace * 3_600_000).toISOString();
  const candidates = await queryAll<AttachmentRow>(
    db,
    `${ATTACHMENT_SELECT} WHERE a.status IN ('pending', 'orphan') AND a.created_at < ? LIMIT 200`,
    cutoff,
  );
  if (candidates.length > 0) {
    await batch(
      db,
      candidates.map((row) =>
        statement(db, "UPDATE attachments SET status = 'orphan' WHERE id = ? AND status = 'pending'", row.id),
      ),
    );
  }
  let deleted = 0;
  if (removeBytes) {
    for (const row of candidates) {
      if (row.storage_key && row.provider_id) {
        const providerRow = await providerRowById(db, row.provider_id);
        const provider = providerRow ? providerFor(providerRow, ctx.env) : null;
        if (provider) {
          try {
            await provider.delete(row.storage_key);
          } catch {
            continue;
          }
        }
      }
      await execute(
        db,
        "UPDATE attachments SET status = 'deleted', deleted_at = ? WHERE id = ?",
        nowIso(ctx.now),
        row.id,
      );
      deleted += 1;
    }
  }
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "attachment.cleanup",
      targetType: "storage",
      targetId: null,
      result: "success",
      severity: "warning",
      detail: { marked: candidates.length, deleted },
    },
    ctx.now,
  );
  return success({ markedAsOrphan: candidates.length, deleted });
}

export async function migrateAttachment(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  await requireReauth(ctx.request, ctx.env, auth, ctx.now);
  const id = ctx.params["id"] ?? "";
  const row = await attachmentRow(db, id);
  if (!row || row.status === "deleted") throw new ApiError(404, "not_found", "The attachment was not found.");
  if (!row.storage_key || !row.provider_id) {
    throw new ApiError(409, "not_stored", "Only stored attachments can be migrated.");
  }
  const body = await readJsonBody(ctx.request);
  const targetId = requireString(body, "targetProviderId", { minLength: 4, maxLength: 128 });
  if (targetId === row.provider_id) {
    throw new ApiError(400, "validation_error", "The attachment already uses this provider.");
  }
  const target = await providerRowById(db, targetId);
  if (!target) throw new ApiError(404, "provider_not_found", "The target provider was not found.");
  if (target.kind !== "googleDrive" && target.kind !== "r2") {
    throw new ApiError(409, "unsupported", `${target.name} is not supported by this deployment yet.`);
  }
  if (target.status !== "connected") {
    throw new ApiError(409, "provider_not_connected", "Connect the target provider first.");
  }
  const targetProvider = providerFor(target, ctx.env);
  const sourceRow = await providerRowById(db, row.provider_id);
  const sourceProvider = sourceRow ? providerFor(sourceRow, ctx.env) : null;
  if (!targetProvider || !sourceProvider) {
    throw new ApiError(503, "storage_not_configured", "Provider credentials are missing.");
  }
  const migrationId = newId();
  const startedAt = nowIso(ctx.now);
  await execute(
    db,
    `INSERT INTO storage_migrations (id, attachment_id, from_provider_id, to_provider_id, status, error, created_at, finished_at)
     VALUES (?, ?, ?, ?, 'running', NULL, ?, NULL)`,
    migrationId,
    id,
    row.provider_id,
    targetId,
    startedAt,
  );

  let bytes: Uint8Array;
  if (Number(row.size_bytes) > MIGRATION_BUFFER_LIMIT) {
    await execute(
      db,
      "UPDATE storage_migrations SET status = 'failed', error = ?, finished_at = ? WHERE id = ?",
      "file_too_large_to_migrate",
      nowIso(ctx.now),
      migrationId,
    );
    throw new ApiError(
      413,
      "file_too_large_to_migrate",
      "This deployment can only migrate files up to 20 MiB through the Worker. Use a provider-side copy.",
    );
  }
  try {
    const source = await sourceProvider.download(row.storage_key);
    bytes = new Uint8Array(await new Response(source.body).arrayBuffer());
  } catch (error) {
    await execute(
      db,
      "UPDATE storage_migrations SET status = 'failed', error = ?, finished_at = ? WHERE id = ?",
      "download_failed",
      nowIso(ctx.now),
      migrationId,
    );
    throw storageFailure(error);
  }
  if (bytes.byteLength > MIGRATION_BUFFER_LIMIT) {
    await execute(
      db,
      "UPDATE storage_migrations SET status = 'failed', error = ?, finished_at = ? WHERE id = ?",
      "file_too_large_to_migrate",
      nowIso(ctx.now),
      migrationId,
    );
    throw new ApiError(
      413,
      "file_too_large_to_migrate",
      "This deployment can only migrate files up to 20 MiB through the Worker. Use a provider-side copy.",
    );
  }
  const checksum = await sha256Hex(bytes);
  if (row.checksum_source === "server" && row.checksum_sha256 && checksum !== row.checksum_sha256) {
    await execute(
      db,
      "UPDATE storage_migrations SET status = 'failed', error = ?, finished_at = ? WHERE id = ?",
      "checksum_mismatch",
      nowIso(ctx.now),
      migrationId,
    );
    throw new ApiError(502, "checksum_mismatch", "The source checksum does not match; migration aborted.");
  }
  let stored;
  try {
    stored = await targetProvider.upload({
      name: row.name,
      mimeType: row.mime_type,
      sizeBytes: bytes.byteLength,
      content: bytes,
    });
  } catch (error) {
    await execute(
      db,
      "UPDATE storage_migrations SET status = 'failed', error = ?, finished_at = ? WHERE id = ?",
      "upload_failed",
      nowIso(ctx.now),
      migrationId,
    );
    throw storageFailure(error);
  }
  const finishedAt = nowIso(ctx.now);
  await batch(db, [
    statement(
      db,
      "UPDATE attachments SET provider_id = ?, storage_key = ?, checksum_sha256 = ?, checksum_source = 'server' WHERE id = ?",
      targetId,
      stored.id,
      checksum,
      id,
    ),
    statement(
      db,
      `INSERT INTO storage_objects (id, attachment_id, provider_id, object_key, size_bytes, checksum, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      newId(),
      id,
      targetId,
      stored.id,
      bytes.byteLength,
      checksum,
      finishedAt,
    ),
    statement(
      db,
      "UPDATE storage_migrations SET status = 'success', finished_at = ? WHERE id = ?",
      finishedAt,
      migrationId,
    ),
  ]);
  try {
    await sourceProvider.delete(row.storage_key);
  } catch {
    // Old object cleanup is best-effort; metadata already points to the new copy.
  }
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "attachment.migrate",
      targetType: "attachment",
      targetId: id,
      result: "success",
      severity: "warning",
      detail: { fromProviderId: row.provider_id, toProviderId: targetId, checksum },
    },
    ctx.now,
  );
  return success({
    migrated: true,
    providerId: targetId,
    storageKey: stored.id,
    checksum,
    sizeBytes: bytes.byteLength,
  });
}

export async function adminAccessAttachment(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const admin = requireAdmin(auth);
  const member = requireActiveMember(auth);
  await requireReauth(ctx.request, ctx.env, auth, ctx.now);
  const id = ctx.params["id"] ?? "";
  const row = await attachmentRow(db, id);
  if (!row || row.status === "deleted") throw new ApiError(404, "not_found", "The attachment was not found.");
  if (row.encryption_mode !== "managed") {
    throw new ApiError(403, "admin_access_denied_e2ee", "E2EE files cannot be decrypted by administrators.");
  }
  if (row.status !== "stored" && row.status !== "archived") {
    throw new ApiError(409, "not_stored", "The attachment has no stored content.");
  }
  if (!row.conversation_id || !(await conversationMembership(db, row.conversation_id, member.id))) {
    throw new ApiError(403, "forbidden", "Administrator access requires membership of the conversation.");
  }
  const body = await readJsonBody(ctx.request);
  const reason = requireString(body, "reason", { minLength: 10, maxLength: 500 });
  const deviceId = requireString(body, "deviceId", { minLength: 8, maxLength: 128 });
  const device = await queryFirst<{ id: string; member_id: string; status: string }>(
    db,
    "SELECT id, member_id, status FROM devices WHERE id = ?",
    deviceId,
  );
  if (!device || device.member_id !== member.id || device.status !== "active") {
    throw new ApiError(403, "forbidden", "A valid administrator device is required.");
  }
  const adminKeys = await queryAll<{ id: string }>(
    db,
    "SELECT id FROM admin_key_versions WHERE admin_account_id = ? AND status = 'active'",
    admin.id,
  );
  if (adminKeys.length === 0) {
    throw new ApiError(409, "admin_key_missing", "Register an administrator public key before requesting file access.");
  }
  const envelopes = await queryAll<{ recipient_id: string; wrapped_key: string; alg: string }>(
    db,
    `SELECT recipient_id, wrapped_key, alg FROM attachment_key_envelopes
      WHERE attachment_id = ? AND recipient_type = 'admin_key'
        AND recipient_id IN (${adminKeys.map(() => "?").join(", ")})`,
    id,
    ...adminKeys.map((key) => key.id),
  );
  if (envelopes.length === 0) {
    throw new ApiError(409, "no_admin_envelope", "No administrator envelope exists for this file.");
  }
  const providerRow = row.provider_id ? await providerRowById(db, row.provider_id) : null;
  const provider = providerRow ? providerFor(providerRow, ctx.env) : null;
  if (!provider || !row.storage_key) {
    throw new ApiError(503, "storage_not_configured", "The file content is not available.");
  }
  let result;
  try {
    result = await provider.download(row.storage_key);
  } catch (error) {
    throw storageFailure(error);
  }
  const timestamp = nowIso(ctx.now);
  const ip = clientIp(ctx.request);
  await execute(
    db,
    `INSERT INTO admin_access_logs
       (id, admin_account_id, conversation_id, message_id, action, reason, device_id, key_version_id, at, ip)
     VALUES (?, ?, ?, ?, 'view_file', ?, ?, ?, ?, ?)`,
    newId(),
    admin.id,
    row.conversation_id,
    row.message_id,
    reason,
    device.id,
    adminKeys[0]!.id,
    timestamp,
    ip,
  );
  await appendAudit(
    db,
    {
      actorType: "admin",
      actorId: admin.id,
      action: "admin.file.view",
      targetType: "attachment",
      targetId: row.id,
      result: "success",
      severity: "critical",
      ip,
      detail: { reason, conversationId: row.conversation_id, deviceId: device.id },
    },
    ctx.now,
  );
  const headers = streamHeaders(row.mime_type, row.name);
  headers["x-kinova-admin-envelopes"] = btoa(JSON.stringify(envelopes));
  headers["content-length"] = String(row.size_bytes);
  return new Response(result.body, { status: 200, headers });
}
