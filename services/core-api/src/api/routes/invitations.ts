import { appendAudit } from "../audit.js";
import { createSession, requireAdmin, requireAuth } from "../auth.js";
import { batch, execute, newId, queryAll, queryFirst, statement } from "../db.js";
import {
  ApiError,
  clientIp,
  nowIso,
  normalizeEmail,
  randomInviteCode,
  randomToken,
  readJsonBody,
  requireDb,
  requireEmail,
  requirePassword,
  requireString,
  sha256Hex,
  success,
  userAgent,
} from "../http.js";
import { hashPassword } from "../password.js";
import { hitRateLimit } from "../rate-limit.js";
import { readSetting } from "../settings-catalog.js";
import { parseDeviceInput } from "../device-input.js";
import type { RouteContext } from "../router.js";
import { actorFor } from "./auth.js";

interface InvitationRow {
  id: string;
  token_hash: string;
  code: string;
  created_by_user_id: string;
  target_user_id: string | null;
  note: string | null;
  expires_at: string;
  max_uses: number;
  uses: number;
  revoked_at: string | null;
  created_at: string;
}

interface RedeemTarget {
  user: {
    id: string;
    email: string;
    display_name: string;
    password_hash: string;
    status: string;
  };
  member: { id: string; status: string; role: string };
}

function inviteStatus(row: InvitationRow, now: () => Date): string {
  if (row.revoked_at) return "cancelled";
  if (row.expires_at <= nowIso(now)) return "expired";
  if (row.uses >= row.max_uses) return "exhausted";
  return "active";
}

function inviteJson(row: InvitationRow, now: () => Date) {
  return {
    id: row.id,
    note: row.note,
    expiresAt: row.expires_at,
    maxUses: row.max_uses,
    uses: row.uses,
    status: inviteStatus(row, now),
    createdAt: row.created_at,
    targetUserId: row.target_user_id,
  };
}

function isCode(value: string): boolean {
  return /^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(value.toUpperCase());
}

async function findInvitation(db: D1Database, tokenOrCode: string): Promise<InvitationRow | null> {
  if (isCode(tokenOrCode)) {
    return queryFirst<InvitationRow>(
      db,
      "SELECT * FROM invitations WHERE code = ?",
      tokenOrCode.toUpperCase(),
    );
  }
  return queryFirst<InvitationRow>(
    db,
    "SELECT * FROM invitations WHERE token_hash = ?",
    await sha256Hex(tokenOrCode),
  );
}

function assertInvitationUsable(row: InvitationRow, now: () => Date): void {
  if (row.revoked_at) {
    throw new ApiError(410, "invite_cancelled", "This invitation was cancelled.");
  }
  if (row.expires_at <= nowIso(now)) {
    throw new ApiError(410, "invite_expired", "This invitation expired.");
  }
  if (row.uses >= row.max_uses) {
    throw new ApiError(410, "invite_exhausted", "This invitation reached its usage limit.");
  }
}

export async function createInvitation(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  const body = await readJsonBody(ctx.request);

  const ttlDefault = await readSetting(db, "membership.inviteTtlHours");
  const usesDefault = await readSetting(db, "membership.maxUses");
  const expiresInHours =
    typeof body["expiresInHours"] === "number" ? body["expiresInHours"] : Number(ttlDefault);
  const maxUses = typeof body["maxUses"] === "number" ? body["maxUses"] : Number(usesDefault);
  if (!Number.isInteger(expiresInHours) || expiresInHours < 1 || expiresInHours > 720) {
    throw new ApiError(400, "validation_error", "expiresInHours must be an integer from 1 to 720.");
  }
  if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 50) {
    throw new ApiError(400, "validation_error", "maxUses must be an integer from 1 to 50.");
  }
  const note = typeof body["note"] === "string" ? body["note"].trim().slice(0, 200) : null;
  const token = `kin_${randomToken(32)}`;
  const code = randomInviteCode();
  const id = newId();
  const createdAt = nowIso(ctx.now);
  const expiresAt = new Date(ctx.now().getTime() + expiresInHours * 3_600_000).toISOString();
  await execute(
    db,
    `INSERT INTO invitations
       (id, token_hash, code, created_by_user_id, target_user_id, note, expires_at, max_uses, uses, revoked_at, created_at)
     VALUES (?, ?, ?, ?, NULL, ?, ?, ?, 0, NULL, ?)`,
    id,
    await sha256Hex(token),
    code,
    auth.user.id,
    note,
    expiresAt,
    maxUses,
    createdAt,
  );
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "invite.create",
      targetType: "invitation",
      targetId: id,
      result: "success",
      detail: { maxUses, expiresInHours },
    },
    ctx.now,
  );
  return success(
    {
      invitation: {
        id,
        token,
        code,
        expiresAt,
        maxUses,
        uses: 0,
        status: "active",
        note,
        createdAt,
      },
    },
    undefined,
    201,
  );
}

export async function listInvitations(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  const rows = await queryAll<InvitationRow & { creator_name: string; target_email: string | null }>(
    db,
    `SELECT i.*, cu.display_name AS creator_name, tu.email AS target_email
       FROM invitations i
       JOIN users cu ON cu.id = i.created_by_user_id
       LEFT JOIN users tu ON tu.id = i.target_user_id
      ORDER BY i.created_at DESC LIMIT 100`,
  );
  return success({
    items: rows.map((row) => ({
      ...inviteJson(row, ctx.now),
      createdBy: row.creator_name,
      targetEmail: row.target_email,
    })),
  });
}

export async function validateInvitation(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const ip = clientIp(ctx.request);
  const limit = await hitRateLimit(db, `invite-validate:${ip ?? "unknown"}`, 60, 900, ctx.now);
  if (!limit.allowed) {
    throw new ApiError(429, "rate_limited", "Too many invitation checks.", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }
  const tokenOrCode = ctx.params["token"] ?? "";
  const row = await findInvitation(db, tokenOrCode);
  if (!row) {
    return success({ valid: false, reason: "not_found" });
  }
  const status = inviteStatus(row, ctx.now);
  return success({
    valid: status === "active",
    reason: status === "active" ? null : status,
    expiresAt: row.expires_at,
    remainingUses: Math.max(0, row.max_uses - row.uses),
    requiresProfile: row.target_user_id === null,
  });
}

async function loadTarget(
  db: D1Database,
  invitation: InvitationRow,
): Promise<RedeemTarget | null> {
  if (!invitation.target_user_id) return null;
  const row = await queryFirst<{
    user_id: string;
    email: string;
    display_name: string;
    password_hash: string;
    user_status: string;
    member_id: string;
    member_status: string;
    member_role: string;
  }>(
    db,
    `SELECT u.id AS user_id, u.email, u.display_name, u.password_hash, u.status AS user_status,
            m.id AS member_id, m.status AS member_status, m.role AS member_role
       FROM users u JOIN family_members m ON m.user_id = u.id
      WHERE u.id = ?`,
    invitation.target_user_id,
  );
  if (!row) return null;
  return {
    user: {
      id: row.user_id,
      email: row.email,
      display_name: row.display_name,
      password_hash: row.password_hash,
      status: row.user_status,
    },
    member: { id: row.member_id, status: row.member_status, role: row.member_role },
  };
}

export async function redeemInvitation(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const ip = clientIp(ctx.request);
  const limit = await hitRateLimit(db, `invite-redeem:${ip ?? "unknown"}`, 10, 900, ctx.now);
  if (!limit.allowed) {
    throw new ApiError(429, "rate_limited", "Too many pairing attempts.", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  const tokenOrCode = ctx.params["token"] ?? "";
  const invitation = await findInvitation(db, tokenOrCode);
  if (!invitation) throw new ApiError(404, "invite_not_found", "This invitation is not valid.");
  assertInvitationUsable(invitation, ctx.now);

  const body = await readJsonBody(ctx.request);
  const device = parseDeviceInput(body);
  const password = requirePassword(body);
  const credentials = await hashPassword(password);
  const timestamp = nowIso(ctx.now);

  const target = await loadTarget(db, invitation);
  let userId: string;
  let memberId: string;
  let memberRole: string;
  let email: string;
  let displayName: string;

  if (target) {
    if (invitation.note !== "member-onboarding" && target.user.password_hash !== "!") {
      throw new ApiError(
        409,
        "account_exists",
        "This invitation is linked to an existing account. Sign in instead.",
      );
    }
    userId = target.user.id;
    memberId = target.member.id;
    memberRole = target.member.role;
    email = target.user.email;
    displayName = target.user.display_name;
  } else {
    email = requireEmail(body);
    displayName = requireString(body, "name", { minLength: 2, maxLength: 120 });
    const existing = await queryFirst<{ id: string }>(db, "SELECT id FROM users WHERE email = ?", email);
    if (existing) {
      throw new ApiError(409, "email_taken", "An account with this email already exists.");
    }
    userId = newId();
    memberId = newId();
    memberRole = "member";
  }

  const maxDevicesValue = await readSetting(db, "devices.maxPerMember");
  const maxDevices = typeof maxDevicesValue === "number" ? maxDevicesValue : 5;
  const activeDevices = await queryFirst<{ total: number }>(
    db,
    "SELECT COUNT(*) AS total FROM devices WHERE member_id = ? AND status = 'active'",
    memberId,
  );
  if (Number(activeDevices?.total ?? 0) >= maxDevices) {
    throw new ApiError(409, "device_limit", "This member reached the maximum number of devices.");
  }

  const deviceId = newId();
  const keyId = newId();

  const consume = await queryFirst<{ uses: number }>(
    db,
    `UPDATE invitations SET uses = uses + 1
      WHERE id = ? AND revoked_at IS NULL AND expires_at > ? AND uses < max_uses
      RETURNING uses`,
    invitation.id,
    timestamp,
  );
  if (!consume) {
    throw new ApiError(410, "invite_exhausted", "This invitation can no longer be used.");
  }

  const statements: D1PreparedStatement[] = [];
  if (target) {
    statements.push(
      statement(
        db,
        `UPDATE users SET password_hash = ?, password_salt = ?, password_iterations = ?, updated_at = ? WHERE id = ?`,
        credentials.hash,
        credentials.salt,
        credentials.iterations,
        timestamp,
        userId,
      ),
      statement(
        db,
        "UPDATE family_members SET status = 'active', joined_at = ?, last_active_at = ? WHERE id = ? AND status = 'invited'",
        timestamp,
        timestamp,
        memberId,
      ),
    );
  } else {
    statements.push(
      statement(
        db,
        `INSERT INTO users (id, email, display_name, password_hash, password_salt, password_iterations, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
        userId,
        normalizeEmail(email),
        displayName,
        credentials.hash,
        credentials.salt,
        credentials.iterations,
        timestamp,
        timestamp,
      ),
      statement(
        db,
        `INSERT INTO family_members (id, user_id, role, status, joined_at, last_active_at, note)
         VALUES (?, ?, 'member', 'active', ?, ?, NULL)`,
        memberId,
        userId,
        timestamp,
        timestamp,
      ),
    );
  }
  statements.push(
    statement(
      db,
      `INSERT INTO devices (id, member_id, name, os, model, current_key_id, registered_at, last_active_at, status, revoked_at, revoked_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', NULL, NULL)`,
      deviceId,
      memberId,
      device.name,
      device.os,
      device.model,
      keyId,
      timestamp,
      timestamp,
    ),
    statement(
      db,
      `INSERT INTO device_keys (id, device_id, version, public_key, alg, created_at, retired_at)
       VALUES (?, ?, 1, ?, ?, ?, NULL)`,
      keyId,
      deviceId,
      device.publicKey,
      device.alg,
      timestamp,
    ),
  );
  try {
    await batch(db, statements);
  } catch (error) {
    await execute(db, "UPDATE invitations SET uses = uses - 1 WHERE id = ? AND uses > 0", invitation.id);
    throw error;
  }

  const session = await createSession(
    ctx.env,
    {
      userId,
      deviceId,
      deviceLabel: `${device.name} (${device.os})`,
      ip,
      userAgent: userAgent(ctx.request),
    },
    ctx.now,
  );
  await appendAudit(
    db,
    {
      actorType: "member",
      actorId: memberId,
      action: "invite.redeem",
      targetType: "invitation",
      targetId: invitation.id,
      result: "success",
      severity: "warning",
      ip,
      detail: { memberId, deviceId },
    },
    ctx.now,
  );
  await appendAudit(
    db,
    {
      actorType: "device",
      actorId: deviceId,
      action: "device.register",
      targetType: "device",
      targetId: deviceId,
      result: "success",
      detail: { memberId, alg: device.alg },
    },
    ctx.now,
  );

  return success(
    {
      user: { id: userId, email, displayName },
      member: { id: memberId, role: memberRole, status: "active" },
      device: { id: deviceId, name: device.name, os: device.os, model: device.model, status: "active" },
      session: {
        id: session.sessionId,
        accessToken: session.accessToken,
        refreshToken: session.refreshToken,
        accessExpiresAt: session.accessExpiresAt,
        refreshExpiresAt: session.refreshExpiresAt,
      },
    },
    undefined,
    201,
  );
}

export async function revokeInvitation(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  const id = ctx.params["id"] ?? "";
  const invitation = await queryFirst<InvitationRow>(db, "SELECT * FROM invitations WHERE id = ?", id);
  if (!invitation) throw new ApiError(404, "not_found", "The invitation was not found.");
  await execute(
    db,
    "UPDATE invitations SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL",
    nowIso(ctx.now),
    id,
  );
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "invite.revoke",
      targetType: "invitation",
      targetId: id,
      result: "success",
      severity: "warning",
    },
    ctx.now,
  );
  return success({ revoked: true });
}
