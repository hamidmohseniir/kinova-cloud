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
  requireDb,
  requireString,
  success,
} from "../http.js";
import {
  findIdempotentResponse,
  idempotencyKey,
  requestFingerprint,
  storeIdempotentResponse,
} from "../idempotency.js";
import { readEncryptionMode, readSetting } from "../settings-catalog.js";
import type { RouteContext } from "../router.js";
import { actorFor } from "./auth.js";
import type { EncryptionMode, MessageKind } from "../types.js";

interface ConversationRow {
  id: string;
  title: string;
  kind: "direct" | "group";
  encryption_mode: EncryptionMode;
  created_by_member_id: string;
  status: "active" | "archived";
  created_at: string;
  updated_at: string;
  message_count: number;
  last_message_at: string | null;
  member_count: number;
}

const CONVERSATION_SELECT = `
  SELECT c.id, c.title, c.kind, c.encryption_mode, c.created_by_member_id, c.status,
         c.created_at, c.updated_at,
         (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id AND m.deleted_at IS NULL) AS message_count,
         (SELECT MAX(m.created_at) FROM messages m WHERE m.conversation_id = c.id AND m.deleted_at IS NULL) AS last_message_at,
         (SELECT COUNT(*) FROM conversation_members cm WHERE cm.conversation_id = c.id AND cm.left_at IS NULL) AS member_count
    FROM conversations c`;

async function membership(
  db: D1Database,
  conversationId: string,
  memberId: string,
): Promise<{ role: string } | null> {
  return queryFirst<{ role: string }>(
    db,
    "SELECT role FROM conversation_members WHERE conversation_id = ? AND member_id = ? AND left_at IS NULL",
    conversationId,
    memberId,
  );
}

async function memberIdsFor(
  db: D1Database,
  conversationIds: string[],
): Promise<Map<string, { id: string; name: string }[]>> {
  const map = new Map<string, { id: string; name: string }[]>();
  if (conversationIds.length === 0) return map;
  const placeholders = conversationIds.map(() => "?").join(", ");
  const rows = await queryAll<{ conversation_id: string; member_id: string; name: string; role: string }>(
    db,
    `SELECT cm.conversation_id, cm.member_id, u.display_name AS name, cm.role
       FROM conversation_members cm
       JOIN family_members m ON m.id = cm.member_id
       JOIN users u ON u.id = m.user_id
      WHERE cm.conversation_id IN (${placeholders}) AND cm.left_at IS NULL
      ORDER BY u.display_name ASC`,
    ...conversationIds,
  );
  for (const row of rows) {
    const bucket = map.get(row.conversation_id) ?? [];
    bucket.push({ id: row.member_id, name: row.name });
    map.set(row.conversation_id, bucket);
  }
  return map;
}

function conversationJson(
  row: ConversationRow,
  memberIds?: { id: string; name: string }[],
) {
  return {
    id: row.id,
    title: row.title,
    kind: row.kind,
    encryptionMode: row.encryption_mode,
    status: row.status,
    createdByMemberId: row.created_by_member_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    messageCount: Number(row.message_count),
    lastMessageAt: row.last_message_at,
    members: memberIds ?? [],
  };
}

export async function listConversations(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const member = requireActiveMember(auth);
  const page = pagination(ctx.url, 50, 100);
  const total = await queryFirst<{ total: number }>(
    db,
    `SELECT COUNT(*) AS total FROM conversations c
       JOIN conversation_members cm ON cm.conversation_id = c.id
      WHERE cm.member_id = ? AND cm.left_at IS NULL`,
    member.id,
  );
  const rows = await queryAll<ConversationRow>(
    db,
    `${CONVERSATION_SELECT}
      JOIN conversation_members cm ON cm.conversation_id = c.id
     WHERE cm.member_id = ? AND cm.left_at IS NULL
     ORDER BY COALESCE(last_message_at, c.updated_at) DESC
     LIMIT ? OFFSET ?`,
    member.id,
    page.pageSize,
    page.offset,
  );
  const members = await memberIdsFor(db, rows.map((row) => row.id));
  return success(
    {
      items: rows.map((row) => conversationJson(row, members.get(row.id) ?? [])),
    },
    { page: page.page, pageSize: page.pageSize, total: Number(total?.total ?? 0) },
  );
}

export async function createConversation(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const member = requireActiveMember(auth);
  const body = await readJsonBody(ctx.request);

  const kind = body["kind"] ?? "group";
  if (kind !== "direct" && kind !== "group") {
    throw new ApiError(400, "validation_error", "kind must be direct or group.");
  }
  const rawMembers = body["memberIds"];
  if (!Array.isArray(rawMembers) || rawMembers.length === 0) {
    throw new ApiError(400, "validation_error", "memberIds must be a non-empty array.");
  }
  const memberIds = [...new Set(rawMembers.map((value) => String(value)))].filter(
    (id) => id !== member.id,
  );
  if (memberIds.length === 0) {
    throw new ApiError(400, "validation_error", "Add at least one other member.");
  }
  if (kind === "direct" && memberIds.length !== 1) {
    throw new ApiError(400, "validation_error", "Direct conversations have exactly one other member.");
  }
  if (kind === "group") {
    requireAdmin(auth);
  }

  const placeholders = memberIds.map(() => "?").join(", ");
  const valid = await queryAll<{ id: string }>(
    db,
    `SELECT id FROM family_members WHERE status = 'active' AND id IN (${placeholders})`,
    ...memberIds,
  );
  if (valid.length !== memberIds.length) {
    throw new ApiError(400, "validation_error", "Every member must be an active family member.");
  }

  if (kind === "direct") {
    const other = memberIds[0]!;
    const existing = await queryFirst<{ id: string }>(
      db,
      `SELECT c.id FROM conversations c
         JOIN conversation_members a ON a.conversation_id = c.id AND a.member_id = ?
         JOIN conversation_members b ON b.conversation_id = c.id AND b.member_id = ?
        WHERE c.kind = 'direct' AND c.status = 'active'
        LIMIT 1`,
      member.id,
      other,
    );
    if (existing) {
      throw new ApiError(409, "direct_exists", "A direct conversation with this member already exists.", {
        conversationId: existing.id,
      });
    }
  }

  const otherName = await queryFirst<{ name: string }>(
    db,
    `SELECT u.display_name AS name FROM family_members m JOIN users u ON u.id = m.user_id WHERE m.id = ?`,
    memberIds[0]!,
  );
  const requestedTitle = body["title"];
  const title =
    kind === "direct"
      ? otherName?.name ?? "Direct conversation"
      : requireString(body, "title", { minLength: 1, maxLength: 120 });
  const requestedMode = body["encryptionMode"];
  const currentMode = await readEncryptionMode(db);
  if (requestedMode !== undefined && requestedMode !== currentMode) {
    throw new ApiError(
      400,
      "encryption_mode_mismatch",
      `New conversations must use the current encryption mode (${currentMode}).`,
    );
  }

  const conversationId = newId();
  const timestamp = nowIso(ctx.now);
  const statements: D1PreparedStatement[] = [
    statement(
      db,
      `INSERT INTO conversations (id, title, kind, encryption_mode, created_by_member_id, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
      conversationId,
      title,
      kind,
      currentMode,
      member.id,
      timestamp,
      timestamp,
    ),
    statement(
      db,
      `INSERT INTO conversation_members (conversation_id, member_id, role, joined_at, left_at)
       VALUES (?, ?, 'admin', ?, NULL)`,
      conversationId,
      member.id,
      timestamp,
    ),
  ];
  for (const id of memberIds) {
    statements.push(
      statement(
        db,
        `INSERT INTO conversation_members (conversation_id, member_id, role, joined_at, left_at)
         VALUES (?, ?, 'member', ?, NULL)`,
        conversationId,
        id,
        timestamp,
      ),
    );
  }
  await batch(db, statements);
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "conversation.create",
      targetType: "conversation",
      targetId: conversationId,
      result: "success",
      detail: { kind, memberCount: memberIds.length + 1 },
    },
    ctx.now,
  );

  const row = await queryFirst<ConversationRow>(
    db,
    `${CONVERSATION_SELECT} WHERE c.id = ?`,
    conversationId,
  );
  const members = await memberIdsFor(db, [conversationId]);
  return success(row ? conversationJson(row, members.get(conversationId) ?? []) : null, undefined, 201);
}

export async function getConversation(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const member = requireActiveMember(auth);
  const conversationId = ctx.params["id"] ?? "";
  if (!(await membership(db, conversationId, member.id))) {
    throw new ApiError(404, "not_found", "The conversation was not found.");
  }
  const row = await queryFirst<ConversationRow>(
    db,
    `${CONVERSATION_SELECT} WHERE c.id = ?`,
    conversationId,
  );
  if (!row) throw new ApiError(404, "not_found", "The conversation was not found.");
  const members = await memberIdsFor(db, [conversationId]);
  return success(conversationJson(row, members.get(conversationId) ?? []));
}

export async function updateConversation(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const member = requireActiveMember(auth);
  const conversationId = ctx.params["id"] ?? "";
  if (!(await membership(db, conversationId, member.id))) {
    throw new ApiError(404, "not_found", "The conversation was not found.");
  }
  requireAdmin(auth);
  const body = await readJsonBody(ctx.request);
  const updates: string[] = [];
  const params: (string | number)[] = [];
  if (body["title"] !== undefined) {
    updates.push("title = ?");
    params.push(requireString(body, "title", { minLength: 1, maxLength: 120 }));
  }
  if (body["status"] !== undefined) {
    if (body["status"] !== "active" && body["status"] !== "archived") {
      throw new ApiError(400, "validation_error", "status must be active or archived.");
    }
    updates.push("status = ?");
    params.push(body["status"] as string);
  }
  if (updates.length === 0) throw new ApiError(400, "validation_error", "No fields to update.");
  updates.push("updated_at = ?");
  params.push(nowIso(ctx.now));
  await execute(
    db,
    `UPDATE conversations SET ${updates.join(", ")} WHERE id = ?`,
    ...params,
    conversationId,
  );
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "conversation.update",
      targetType: "conversation",
      targetId: conversationId,
      result: "success",
      detail: Object.fromEntries(
        Object.entries(body).filter(([key]) => key === "title" || key === "status"),
      ),
    },
    ctx.now,
  );
  const row = await queryFirst<ConversationRow>(
    db,
    `${CONVERSATION_SELECT} WHERE c.id = ?`,
    conversationId,
  );
  return success(row ? conversationJson(row) : null);
}

export async function addMembers(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const member = requireActiveMember(auth);
  const conversationId = ctx.params["id"] ?? "";
  if (!(await membership(db, conversationId, member.id))) {
    throw new ApiError(404, "not_found", "The conversation was not found.");
  }
  requireAdmin(auth);
  const conversation = await queryFirst<{ id: string; updated_at: string }>(
    db,
    "SELECT id, updated_at FROM conversations WHERE id = ?",
    conversationId,
  );
  if (!conversation) throw new ApiError(404, "not_found", "The conversation was not found.");
  const body = await readJsonBody(ctx.request);
  const raw = body["memberIds"];
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new ApiError(400, "validation_error", "memberIds must be a non-empty array.");
  }
  const ids = [...new Set(raw.map((value) => String(value)))];
  const placeholders = ids.map(() => "?").join(", ");
  const valid = await queryAll<{ id: string }>(
    db,
    `SELECT id FROM family_members WHERE status = 'active' AND id IN (${placeholders})`,
    ...ids,
  );
  if (valid.length !== ids.length) {
    throw new ApiError(400, "validation_error", "Every member must be active.");
  }
  const timestamp = nowIso(ctx.now);
  await batch(
    db,
    ids.map((id) =>
      statement(
        db,
        `INSERT INTO conversation_members (conversation_id, member_id, role, joined_at, left_at)
         VALUES (?, ?, 'member', ?, NULL)
         ON CONFLICT (conversation_id, member_id) DO UPDATE SET left_at = NULL`,
        conversationId,
        id,
        timestamp,
      ),
    ),
  );
  await execute(db, "UPDATE conversations SET updated_at = ? WHERE id = ?", timestamp, conversationId);
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "conversation.member_add",
      targetType: "conversation",
      targetId: conversationId,
      result: "success",
      detail: { memberIds: ids },
    },
    ctx.now,
  );
  return success({ added: ids });
}

export async function removeMember(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const actor = requireActiveMember(auth);
  const conversationId = ctx.params["id"] ?? "";
  if (!(await membership(db, conversationId, actor.id))) {
    throw new ApiError(404, "not_found", "The conversation was not found.");
  }
  requireAdmin(auth);
  const memberId = ctx.params["memberId"] ?? "";
  const row = await queryFirst<{ role: string }>(
    db,
    "SELECT role FROM conversation_members WHERE conversation_id = ? AND member_id = ? AND left_at IS NULL",
    conversationId,
    memberId,
  );
  if (!row) throw new ApiError(404, "not_found", "The member is not part of this conversation.");
  if (row.role === "admin") {
    const admins = await queryFirst<{ total: number }>(
      db,
      `SELECT COUNT(*) AS total FROM conversation_members
        WHERE conversation_id = ? AND role = 'admin' AND left_at IS NULL`,
      conversationId,
    );
    if (Number(admins?.total ?? 0) <= 1) {
      throw new ApiError(409, "last_admin", "The last conversation administrator cannot be removed.");
    }
  }
  await execute(
    db,
    "UPDATE conversation_members SET left_at = ? WHERE conversation_id = ? AND member_id = ?",
    nowIso(ctx.now),
    conversationId,
    memberId,
  );
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "conversation.member_remove",
      targetType: "conversation",
      targetId: conversationId,
      result: "success",
      severity: "warning",
      detail: { memberId },
    },
    ctx.now,
  );
  return success({ removed: true });
}

interface MessageRow {
  id: string;
  conversation_id: string;
  sender_member_id: string;
  sender_name: string;
  sender_device_id: string | null;
  kind: MessageKind;
  ciphertext: string;
  encryption_mode: EncryptionMode;
  key_version: number;
  created_at: string;
}

/**
 * Active device public keys for every member of a conversation. Senders need
 * this to build one key envelope per recipient device in both encryption modes.
 */
export async function conversationRecipientKeys(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const member = requireActiveMember(auth);
  const conversationId = ctx.params["id"] ?? "";
  if (!(await membership(db, conversationId, member.id))) {
    throw new ApiError(404, "not_found", "The conversation was not found.");
  }
  const rows = await queryAll<{
    device_id: string;
    member_id: string;
    member_name: string;
    device_name: string;
    key_id: string;
    public_key: string;
    alg: string;
    version: number;
  }>(
    db,
    `SELECT d.id AS device_id, d.member_id, u.display_name AS member_name, d.name AS device_name,
            dk.id AS key_id, dk.public_key, dk.alg, dk.version
       FROM devices d
       JOIN conversation_members cm ON cm.member_id = d.member_id AND cm.left_at IS NULL
       JOIN family_members fm ON fm.id = d.member_id
       JOIN users u ON u.id = fm.user_id
       JOIN device_keys dk ON dk.id = d.current_key_id
      WHERE cm.conversation_id = ? AND d.status = 'active'
      ORDER BY d.registered_at ASC`,
    conversationId,
  );
  return success({
    items: rows.map((row) => ({
      deviceId: row.device_id,
      memberId: row.member_id,
      memberName: row.member_name,
      deviceName: row.device_name,
      keyId: row.key_id,
      publicKey: row.public_key,
      alg: row.alg,
      version: Number(row.version),
    })),
  });
}

export async function listMessages(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const member = requireActiveMember(auth);
  const conversationId = ctx.params["id"] ?? "";
  if (!(await membership(db, conversationId, member.id))) {
    throw new ApiError(404, "not_found", "The conversation was not found.");
  }
  const deviceHeader = ctx.request.headers.get("x-kinova-device")?.trim() ?? null;
  const device = deviceHeader ? await requireDevice(ctx.request, ctx.env, auth, ctx.now) : null;
  const limitRaw = Number(ctx.url.searchParams.get("limit") ?? "50");
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(100, Math.floor(limitRaw)) : 50;
  const before = ctx.url.searchParams.get("before");
  const rows = before
    ? await queryAll<MessageRow>(
        db,
        `SELECT m.id, m.conversation_id, m.sender_member_id, u.display_name AS sender_name,
                m.sender_device_id, m.kind, m.ciphertext, m.encryption_mode, m.key_version, m.created_at
           FROM messages m
           JOIN family_members fm ON fm.id = m.sender_member_id
           JOIN users u ON u.id = fm.user_id
          WHERE m.conversation_id = ? AND m.deleted_at IS NULL AND m.created_at < ?
          ORDER BY m.created_at DESC LIMIT ?`,
        conversationId,
        before,
        limit,
      )
    : await queryAll<MessageRow>(
        db,
        `SELECT m.id, m.conversation_id, m.sender_member_id, u.display_name AS sender_name,
                m.sender_device_id, m.kind, m.ciphertext, m.encryption_mode, m.key_version, m.created_at
           FROM messages m
           JOIN family_members fm ON fm.id = m.sender_member_id
           JOIN users u ON u.id = fm.user_id
          WHERE m.conversation_id = ? AND m.deleted_at IS NULL
          ORDER BY m.created_at DESC LIMIT ?`,
        conversationId,
        limit,
      );

  const envelopeRows = device && rows.length > 0
    ? await queryAll<{ message_id: string; wrapped_key: string; alg: string }>(
        db,
        `SELECT message_id, wrapped_key, alg FROM message_key_envelopes
          WHERE recipient_type = 'device' AND recipient_id = ?
            AND message_id IN (${rows.map(() => "?").join(", ")})`,
        device.id,
        ...rows.map((row) => row.id),
      )
    : [];
  const envelopeMap = new Map(envelopeRows.map((row) => [row.message_id, row]));

  const items = rows.map((row) => {
    const envelope = envelopeMap.get(row.id);
    return {
      id: row.id,
      conversationId: row.conversation_id,
      senderMemberId: row.sender_member_id,
      senderName: row.sender_name,
      senderDeviceId: row.sender_device_id,
      kind: row.kind,
      encryptionMode: row.encryption_mode,
      keyVersion: Number(row.key_version),
      createdAt: row.created_at,
      ciphertext: device ? row.ciphertext : null,
      envelope: envelope
        ? { wrappedKey: envelope.wrapped_key, alg: envelope.alg }
        : null,
    };
  });
  return success({ items }, { hasMore: rows.length === limit });
}

interface EnvelopeInput {
  recipientType: string;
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
      recipientType: record["recipientType"] as string,
      recipientId,
      wrappedKey,
      alg,
    };
  });
}

export async function sendMessage(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const member = requireActiveMember(auth);
  const conversationId = ctx.params["id"] ?? "";
  const conversation = await queryFirst<{
    id: string;
    status: string;
    encryption_mode: EncryptionMode;
  }>(
    db,
    "SELECT id, status, encryption_mode FROM conversations WHERE id = ?",
    conversationId,
  );
  if (!conversation || !(await membership(db, conversationId, member.id))) {
    throw new ApiError(404, "not_found", "The conversation was not found.");
  }
  if (conversation.status !== "active") {
    throw new ApiError(409, "conversation_archived", "Archived conversations cannot receive messages.");
  }
  const device = await requireDevice(ctx.request, ctx.env, auth, ctx.now);

  const body = await readJsonBody(ctx.request);
  const key = idempotencyKey(ctx.request);
  let fingerprint = "";
  if (key) {
    fingerprint = await requestFingerprint(ctx.request, { conversationId, body });
    const cached = await findIdempotentResponse(db, auth.user.id, key, fingerprint, ctx.now);
    if (cached) return success(cached.body, undefined, cached.status);
  }

  const kindRaw = body["kind"] ?? "text";
  if (!["text", "image", "file", "voice", "system"].includes(String(kindRaw))) {
    throw new ApiError(400, "validation_error", "Unknown message kind.");
  }
  const kind = kindRaw as MessageKind;
  if (kind === "system" && !auth.admin) {
    throw new ApiError(403, "forbidden", "Only administrators can create system messages.");
  }
  const ciphertext = requireString(body, "ciphertext", { minLength: 16, maxLength: 1_048_576, trim: false });
  const maxBytesValue = await readSetting(db, "messaging.maxMessageBytes");
  const maxBytes = typeof maxBytesValue === "number" ? maxBytesValue : 65_536;
  if (ciphertext.length > maxBytes) {
    throw new ApiError(413, "message_too_large", "The encrypted payload exceeds the message size limit.");
  }
  const requestedMode = body["encryptionMode"];
  const currentMode = await readEncryptionMode(db);
  if (requestedMode !== currentMode) {
    throw new ApiError(
      400,
      "encryption_mode_mismatch",
      `New messages must use the current encryption mode (${currentMode}).`,
    );
  }
  const encryptionMode: EncryptionMode = currentMode;
  const keyVersionRaw = body["keyVersion"] ?? 1;
  if (!Number.isInteger(keyVersionRaw) || (keyVersionRaw as number) < 1) {
    throw new ApiError(400, "validation_error", "keyVersion must be a positive integer.");
  }
  const keyVersion = keyVersionRaw as number;
  const envelopes = parseEnvelopes(body);

  const activeDeviceRows = await queryAll<{ id: string }>(
    db,
    `SELECT d.id FROM devices d
       JOIN conversation_members cm ON cm.member_id = d.member_id AND cm.left_at IS NULL
      WHERE cm.conversation_id = ? AND d.status = 'active'`,
    conversationId,
  );
  const expectedDeviceIds = new Set(activeDeviceRows.map((row) => row.id));
  const adminKeyRows =
    encryptionMode === "managed"
      ? await queryAll<{ id: string }>(db, "SELECT id FROM admin_key_versions WHERE status = 'active'")
      : [];
  if (encryptionMode === "managed" && adminKeyRows.length === 0) {
    throw new ApiError(
      409,
      "admin_key_missing",
      "Managed encryption requires at least one active administrator public key.",
    );
  }

  const deviceEnvelopes = envelopes.filter((entry) => entry.recipientType === "device");
  const adminEnvelopes = envelopes.filter((entry) => entry.recipientType === "admin_key");
  if (encryptionMode === "e2ee" && adminEnvelopes.length > 0) {
    throw new ApiError(
      400,
      "e2ee_admin_envelope_forbidden",
      "E2EE messages must not contain an administrator envelope.",
    );
  }
  const delivered = new Set(deviceEnvelopes.map((entry) => entry.recipientId));
  if (delivered.size !== deviceEnvelopes.length) {
    throw new ApiError(400, "validation_error", "Duplicate device envelopes are not allowed.");
  }
  if (delivered.size !== expectedDeviceIds.size || [...expectedDeviceIds].some((id) => !delivered.has(id))) {
    throw new ApiError(
      400,
      "envelope_coverage",
      "Envelopes must cover exactly the active devices of all conversation members.",
    );
  }
  if (encryptionMode === "managed") {
    const adminIds = new Set(adminEnvelopes.map((entry) => entry.recipientId));
    if (adminIds.size !== adminEnvelopes.length) {
      throw new ApiError(400, "validation_error", "Duplicate administrator envelopes are not allowed.");
    }
    const expectedAdminIds = adminKeyRows.map((row) => row.id);
    if (
      adminIds.size !== expectedAdminIds.length ||
      expectedAdminIds.some((id) => !adminIds.has(id))
    ) {
      throw new ApiError(
        400,
        "admin_envelope_coverage",
        "The administrator envelopes must cover every active administrator key version.",
      );
    }
  }

  const messageId = newId();
  const timestamp = nowIso(ctx.now);
  const statements: D1PreparedStatement[] = [
    statement(
      db,
      `INSERT INTO messages
         (id, conversation_id, sender_member_id, sender_device_id, kind, ciphertext, encryption_mode, key_version, created_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      messageId,
      conversationId,
      member.id,
      device.id,
      kind,
      ciphertext,
      encryptionMode,
      keyVersion,
      timestamp,
    ),
  ];
  for (const envelope of envelopes) {
    statements.push(
      statement(
        db,
        `INSERT INTO message_key_envelopes
           (id, message_id, recipient_type, recipient_id, wrapped_key, alg, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        newId(),
        messageId,
        envelope.recipientType,
        envelope.recipientId,
        envelope.wrappedKey,
        envelope.alg,
        timestamp,
      ),
    );
  }
  statements.push(
    statement(
      db,
      "UPDATE conversations SET updated_at = ?, encryption_mode = ? WHERE id = ?",
      timestamp,
      encryptionMode,
      conversationId,
    ),
  );
  await batch(db, statements);

  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "message.send",
      targetType: "message",
      targetId: messageId,
      result: "success",
      detail: { conversationId, encryptionMode, kind, envelopeCount: envelopes.length },
    },
    ctx.now,
  );

  const payload = {
    id: messageId,
    conversationId,
    senderMemberId: member.id,
    senderDeviceId: device.id,
    kind,
    encryptionMode,
    keyVersion,
    createdAt: timestamp,
  };
  if (key) {
    await storeIdempotentResponse(
      db,
      {
        userId: auth.user.id,
        key,
        fingerprint,
        status: 201,
        body: payload,
        ttlSeconds: 86_400,
      },
      ctx.now,
    );
  }
  return success(payload, undefined, 201);
}

export async function addReceipt(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const member = requireActiveMember(auth);
  const device = await requireDevice(ctx.request, ctx.env, auth, ctx.now);
  const messageId = ctx.params["id"] ?? "";
  const message = await queryFirst<{ conversation_id: string }>(
    db,
    "SELECT conversation_id FROM messages WHERE id = ? AND deleted_at IS NULL",
    messageId,
  );
  if (!message || !(await membership(db, message.conversation_id, member.id))) {
    throw new ApiError(404, "not_found", "The message was not found.");
  }
  const enabled = await readSetting(db, "messaging.receipts");
  if (enabled !== true) {
    throw new ApiError(409, "receipts_disabled", "Delivery receipts are disabled by policy.");
  }
  const body = await readJsonBody(ctx.request);
  const status = body["status"];
  if (status !== "delivered" && status !== "read") {
    throw new ApiError(400, "validation_error", "status must be delivered or read.");
  }
  await execute(
    db,
    `INSERT INTO message_receipts (message_id, device_id, status, at) VALUES (?, ?, ?, ?)
     ON CONFLICT (message_id, device_id, status) DO UPDATE SET at = excluded.at`,
    messageId,
    device.id,
    status,
    nowIso(ctx.now),
  );
  return success({ recorded: true });
}

export interface AdminAccessResult {
  messages: {
    id: string;
    ciphertext: string;
    encryptionMode: EncryptionMode;
    keyVersion: number;
    createdAt: string;
    envelopes: { recipientId: string; wrappedKey: string; alg: string }[];
  }[];
}

export async function adminAccess(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const admin = requireAdmin(auth);
  const member = requireActiveMember(auth);
  await requireReauth(ctx.request, ctx.env, auth, ctx.now);
  const conversationId = ctx.params["id"] ?? "";
  if (!(await membership(db, conversationId, member.id))) {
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
  const messageId = typeof body["messageId"] === "string" ? body["messageId"] : null;
  const adminKeyRows = await queryAll<{ id: string }>(
    db,
    "SELECT id FROM admin_key_versions WHERE admin_account_id = ? AND status = 'active'",
    admin.id,
  );
  if (adminKeyRows.length === 0) {
    throw new ApiError(
      409,
      "admin_key_missing",
      "Register an administrator public key before requesting content access.",
    );
  }

  let rows: MessageRow[];
  if (messageId) {
    const row = await queryFirst<MessageRow>(
      db,
      `SELECT m.id, m.conversation_id, m.sender_member_id, u.display_name AS sender_name,
              m.sender_device_id, m.kind, m.ciphertext, m.encryption_mode, m.key_version, m.created_at
         FROM messages m
         JOIN family_members fm ON fm.id = m.sender_member_id
         JOIN users u ON u.id = fm.user_id
        WHERE m.id = ? AND m.conversation_id = ? AND m.deleted_at IS NULL`,
      messageId,
      conversationId,
    );
    rows = row ? [row] : [];
    if (!row) throw new ApiError(404, "not_found", "The message was not found.");
    if (row.encryption_mode === "e2ee") {
      throw new ApiError(
        403,
        "admin_access_denied_e2ee",
        "E2EE messages cannot be decrypted by administrators.",
      );
    }
  } else {
    rows = await queryAll<MessageRow>(
      db,
      `SELECT m.id, m.conversation_id, m.sender_member_id, u.display_name AS sender_name,
              m.sender_device_id, m.kind, m.ciphertext, m.encryption_mode, m.key_version, m.created_at
         FROM messages m
         JOIN family_members fm ON fm.id = m.sender_member_id
         JOIN users u ON u.id = fm.user_id
        WHERE m.conversation_id = ? AND m.deleted_at IS NULL AND m.encryption_mode = 'managed'
        ORDER BY m.created_at DESC LIMIT 50`,
      conversationId,
    );
    if (rows.length === 0) {
      throw new ApiError(409, "no_managed_content", "This conversation has no managed-encryption messages.");
    }
  }

  const keyIds = adminKeyRows.map((row) => row.id);
  const envelopeRows = await queryAll<{
    message_id: string;
    recipient_id: string;
    wrapped_key: string;
    alg: string;
  }>(
    db,
    `SELECT message_id, recipient_id, wrapped_key, alg FROM message_key_envelopes
      WHERE recipient_type = 'admin_key'
        AND recipient_id IN (${keyIds.map(() => "?").join(", ")})
        AND message_id IN (${rows.map(() => "?").join(", ")})`,
    ...keyIds,
    ...rows.map((row) => row.id),
  );
  const byMessage = new Map<string, { recipientId: string; wrappedKey: string; alg: string }[]>();
  for (const row of envelopeRows) {
    const bucket = byMessage.get(row.message_id) ?? [];
    bucket.push({ recipientId: row.recipient_id, wrappedKey: row.wrapped_key, alg: row.alg });
    byMessage.set(row.message_id, bucket);
  }
  const accessible = rows.filter((row) => (byMessage.get(row.id)?.length ?? 0) > 0);
  if (accessible.length === 0) {
    throw new ApiError(409, "no_admin_envelope", "No administrator envelope exists for these messages.");
  }

  const timestamp = nowIso(ctx.now);
  const ip = clientIp(ctx.request);
  const auditStatements: D1PreparedStatement[] = [];
  for (const row of accessible) {
    auditStatements.push(
      statement(
        db,
        `INSERT INTO admin_access_logs
           (id, admin_account_id, conversation_id, message_id, action, reason, device_id, key_version_id, at, ip)
         VALUES (?, ?, ?, ?, 'view_messages', ?, ?, ?, ?, ?)`,
        newId(),
        admin.id,
        conversationId,
        row.id,
        reason,
        device.id,
        adminKeyRows[0]!.id,
        timestamp,
        ip,
      ),
    );
  }
  await batch(db, auditStatements);
  await appendAudit(
    db,
    {
      actorType: "admin",
      actorId: admin.id,
      action: "admin.content.view",
      targetType: "conversation",
      targetId: conversationId,
      result: "success",
      severity: "critical",
      ip,
      detail: { reason, messageCount: accessible.length, deviceId: device.id },
    },
    ctx.now,
  );

  const result: AdminAccessResult = {
    messages: accessible.map((row) => ({
      id: row.id,
      ciphertext: row.ciphertext,
      encryptionMode: row.encryption_mode,
      keyVersion: Number(row.key_version),
      createdAt: row.created_at,
      envelopes: byMessage.get(row.id) ?? [],
    })),
  };
  return success(result);
}

export async function searchMessages(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const member = requireActiveMember(auth);
  const conversationId = ctx.params["id"] ?? "";
  const row = await membership(db, conversationId, member.id);
  if (!row) throw new ApiError(404, "not_found", "The conversation was not found.");
  throw new ApiError(
    422,
    "server_search_unsupported",
    "Message bodies are encrypted at rest. Search must run on the client over decrypted content.",
  );
}
