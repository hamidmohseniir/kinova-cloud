import { appendAudit } from "../audit.js";
import { requireActiveMember, requireAdmin, requireAuth } from "../auth.js";
import { batch, newId, queryAll, queryFirst, statement } from "../db.js";
import {
  ApiError,
  nowIso,
  pagination,
  randomInviteCode,
  randomToken,
  readJsonBody,
  requireDb,
  requireEmail,
  requireString,
  sha256Hex,
  success,
} from "../http.js";
import { readSetting } from "../settings-catalog.js";
import type { RouteContext } from "../router.js";
import { actorFor } from "./auth.js";
import type { MemberRole, MemberStatus } from "../types.js";

interface MemberRow {
  id: string;
  user_id: string;
  name: string;
  email: string;
  role: MemberRole;
  status: MemberStatus;
  joined_at: string;
  last_active_at: string | null;
  note: string | null;
  device_count: number;
}

const SORT_COLUMNS: Record<string, string> = {
  name: "u.display_name",
  joinedAt: "m.joined_at",
  lastActive: "m.last_active_at",
  role: "m.role",
};

function memberJson(row: MemberRow, includeNote: boolean) {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    email: row.email,
    role: row.role,
    status: row.status,
    joinedAt: row.joined_at,
    lastActiveAt: row.last_active_at,
    deviceCount: Number(row.device_count),
    ...(includeNote ? { note: row.note } : {}),
  };
}

const MEMBER_SELECT = `
  SELECT m.id, m.user_id, u.display_name AS name, u.email, m.role, m.status,
         m.joined_at, m.last_active_at, m.note,
         (SELECT COUNT(*) FROM devices d WHERE d.member_id = m.id AND d.status = 'active') AS device_count
    FROM family_members m
    JOIN users u ON u.id = m.user_id`;

export async function listMembers(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const viewer = requireActiveMember(auth);
  const isAdmin = Boolean(auth.admin && auth.admin.status === "active");
  const page = pagination(ctx.url, 50, 200);

  const conditions: string[] = [];
  const params: (string | number)[] = [];
  const status = ctx.url.searchParams.get("status");
  if (status) {
    if (!["active", "invited", "suspended"].includes(status)) {
      throw new ApiError(400, "validation_error", "Unknown status filter.");
    }
    conditions.push("m.status = ?");
    params.push(status);
  }
  const search = ctx.url.searchParams.get("q");
  if (search && search.trim()) {
    const escaped = search.trim().replace(/[\\%_]/g, (char) => `\\${char}`);
    conditions.push("(u.display_name LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\')");
    params.push(`%${escaped}%`, `%${escaped}%`);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const sortKey = ctx.url.searchParams.get("sort") ?? "joinedAt";
  const sortColumn = SORT_COLUMNS[sortKey] ?? SORT_COLUMNS["joinedAt"]!;
  const order = ctx.url.searchParams.get("order") === "asc" ? "ASC" : "DESC";

  const total = await queryFirst<{ total: number }>(
    db,
    `SELECT COUNT(*) AS total FROM family_members m JOIN users u ON u.id = m.user_id ${where}`,
    ...params,
  );
  const rows = await queryAll<MemberRow>(
    db,
    `${MEMBER_SELECT} ${where} ORDER BY ${sortColumn} ${order}, m.id ASC LIMIT ? OFFSET ?`,
    ...params,
    page.pageSize,
    page.offset,
  );
  return success(
    { items: rows.map((row) => memberJson(row, isAdmin)) },
    { page: page.page, pageSize: page.pageSize, total: Number(total?.total ?? 0), viewer: viewer.role },
  );
}

export async function getMember(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireActiveMember(auth);
  const isAdmin = Boolean(auth.admin && auth.admin.status === "active");
  const row = await queryFirst<MemberRow>(
    db,
    `${MEMBER_SELECT} WHERE m.id = ?`,
    ctx.params["id"] ?? "",
  );
  if (!row || (!isAdmin && row.status === "suspended")) {
    throw new ApiError(404, "not_found", "The member was not found.");
  }
  return success(memberJson(row, isAdmin));
}

export async function createMember(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const admin = requireAdmin(auth);
  const body = await readJsonBody(ctx.request);
  const name = requireString(body, "name", { minLength: 2, maxLength: 120 });
  const email = requireEmail(body);
  const roleRaw = body["role"] ?? "member";
  if (roleRaw !== "member" && roleRaw !== "admin" && roleRaw !== "restricted") {
    throw new ApiError(400, "validation_error", "Role must be member, admin or restricted.");
  }
  const role = roleRaw as MemberRole;

  const existing = await queryFirst<{ id: string }>(db, "SELECT id FROM users WHERE email = ?", email);
  if (existing) {
    throw new ApiError(409, "email_taken", "An account with this email already exists.");
  }

  const ttlHoursValue = await readSetting(db, "membership.inviteTtlHours");
  const ttlHours = typeof ttlHoursValue === "number" ? ttlHoursValue : 24;
  const userId = newId();
  const memberId = newId();
  const invitationId = newId();
  const token = `kin_${randomToken(32)}`;
  const code = randomInviteCode();
  const timestamp = nowIso(ctx.now);
  const expiresAt = new Date(ctx.now().getTime() + ttlHours * 3_600_000).toISOString();

  await batch(db, [
    statement(
      db,
      `INSERT INTO users (id, email, display_name, password_hash, password_salt, password_iterations, status, created_at, updated_at)
       VALUES (?, ?, ?, '!', '', 1, 'active', ?, ?)`,
      userId,
      email,
      name,
      timestamp,
      timestamp,
    ),
    statement(
      db,
      `INSERT INTO family_members (id, user_id, role, status, joined_at, last_active_at, note)
       VALUES (?, ?, ?, 'invited', ?, NULL, NULL)`,
      memberId,
      userId,
      role,
      timestamp,
    ),
    statement(
      db,
      `INSERT INTO invitations
         (id, token_hash, code, created_by_user_id, target_user_id, note, expires_at, max_uses, uses, revoked_at, created_at)
       VALUES (?, ?, ?, ?, ?, 'member-onboarding', ?, 1, 0, NULL, ?)`,
      invitationId,
      await sha256Hex(token),
      code,
      auth.user.id,
      userId,
      expiresAt,
      timestamp,
    ),
  ]);

  await appendAudit(
    db,
    {
      ...actorFor({ ...auth, admin: { id: admin.id, status: "active" } }),
      action: "member.create",
      targetType: "member",
      targetId: memberId,
      result: "success",
      detail: { email, role, invitationId },
    },
    ctx.now,
  );

  return success(
    {
      member: {
        id: memberId,
        userId,
        name,
        email,
        role,
        status: "invited",
        joinedAt: timestamp,
        lastActiveAt: null,
        deviceCount: 0,
      },
      invitation: {
        id: invitationId,
        token,
        code,
        expiresAt,
        maxUses: 1,
        uses: 0,
        note: "member-onboarding",
      },
    },
    undefined,
    201,
  );
}

export async function updateMember(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  const memberId = ctx.params["id"] ?? "";
  const member = await queryFirst<MemberRow>(db, `${MEMBER_SELECT} WHERE m.id = ?`, memberId);
  if (!member) throw new ApiError(404, "not_found", "The member was not found.");

  const body = await readJsonBody(ctx.request);
  const updates: string[] = [];
  const params: (string | number | null)[] = [];
  const auditDetail: Record<string, unknown> = {};

  const name = body["name"];
  if (name !== undefined) {
    if (typeof name !== "string" || name.trim().length < 2 || name.trim().length > 120) {
      throw new ApiError(400, "validation_error", "name must be 2 to 120 characters.");
    }
    updates.push("u.display_name = ?");
    params.push(name.trim());
    auditDetail["name"] = name.trim();
  }
  const note = body["note"];
  if (note !== undefined) {
    if (note !== null && typeof note !== "string") {
      throw new ApiError(400, "validation_error", "note must be a string or null.");
    }
    const trimmed = typeof note === "string" ? (note.trim() || null) : null;
    updates.push("m.note = ?");
    params.push(trimmed);
    auditDetail["note"] = trimmed;
  }
  const role = body["role"];
  if (role !== undefined) {
    if (role !== "owner" && role !== "admin" && role !== "member" && role !== "restricted") {
      throw new ApiError(400, "validation_error", "Unknown role.");
    }
    if (member.role === "owner" && role !== "owner") {
      const ownerCount = await queryFirst<{ total: number }>(
        db,
        "SELECT COUNT(*) AS total FROM family_members WHERE role = 'owner' AND status = 'active'",
      );
      if (Number(ownerCount?.total ?? 0) <= 1) {
        throw new ApiError(409, "last_owner", "The last active owner cannot be demoted.");
      }
    }
    updates.push("m.role = ?");
    params.push(role as string);
    auditDetail["role"] = role;
  }
  const status = body["status"];
  if (status !== undefined) {
    if (status !== "active" && status !== "invited" && status !== "suspended") {
      throw new ApiError(400, "validation_error", "Unknown status.");
    }
    if (status === "active" && member.status === "invited") {
      throw new ApiError(
        409,
        "invite_pending",
        "An invited member becomes active after completing the invitation.",
      );
    }
    if (member.role === "owner" && status === "suspended") {
      throw new ApiError(409, "owner_required", "The family owner cannot be suspended.");
    }
    updates.push("m.status = ?");
    params.push(status as string);
    auditDetail["status"] = status;
  }

  if (updates.length === 0) {
    throw new ApiError(400, "validation_error", "No updatable fields were provided.");
  }

  const needsUserUpdate = updates.some((entry) => entry.startsWith("u."));
  const needsMemberUpdate = updates.some((entry) => entry.startsWith("m."));
  const statements: D1PreparedStatement[] = [];
  if (needsUserUpdate) {
    statements.push(
      statement(
        db,
        `UPDATE users SET display_name = ?, updated_at = ? WHERE id = ?`,
        (auditDetail["name"] as string | undefined) ?? member.name,
        nowIso(ctx.now),
        member.user_id,
      ),
    );
  }
  if (needsMemberUpdate) {
    const setClauses: string[] = [];
    const memberParams: (string | number | null)[] = [];
    if (updates.includes("m.note = ?")) {
      setClauses.push("note = ?");
      memberParams.push((auditDetail["note"] as string | null | undefined) ?? null);
    }
    if (updates.includes("m.role = ?")) {
      setClauses.push("role = ?");
      memberParams.push(auditDetail["role"] as string);
    }
    if (updates.includes("m.status = ?")) {
      setClauses.push("status = ?");
      memberParams.push(auditDetail["status"] as string);
    }
    statements.push(statement(db, `UPDATE family_members SET ${setClauses.join(", ")} WHERE id = ?`, ...memberParams, memberId));
  }

  if (auditDetail["status"] === "suspended") {
    statements.push(
      statement(
        db,
        "UPDATE devices SET status = 'revoked', revoked_at = ? WHERE member_id = ? AND status = 'active'",
        nowIso(ctx.now),
        memberId,
      ),
    );
    statements.push(
      statement(
        db,
        `UPDATE sessions SET revoked_at = ?, revoked_reason = 'member_suspended'
          WHERE user_id = ? AND revoked_at IS NULL`,
        nowIso(ctx.now),
        member.user_id,
      ),
    );
  }
  await batch(db, statements);

  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "member.update",
      targetType: "member",
      targetId: memberId,
      result: "success",
      severity: auditDetail["status"] === "suspended" ? "warning" : "info",
      detail: auditDetail,
    },
    ctx.now,
  );

  const updated = await queryFirst<MemberRow>(db, `${MEMBER_SELECT} WHERE m.id = ?`, memberId);
  return success(updated ? memberJson(updated, true) : null);
}
