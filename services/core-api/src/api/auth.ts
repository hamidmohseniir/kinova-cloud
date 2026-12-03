import { execute, queryFirst } from "./db.js";
import { ApiError, parseIntEnv, randomToken, sha256Hex } from "./http.js";
import type { CoreApiEnv } from "../version.js";

export interface UserRow {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  password_salt: string;
  password_iterations: number;
  status: "active" | "disabled";
  created_at: string;
  updated_at: string;
}

export interface SessionRow {
  id: string;
  user_id: string;
  device_id: string | null;
  device_label: string;
  ip: string | null;
  user_agent: string | null;
  access_expires_at: string;
  refresh_expires_at: string;
  created_at: string;
  last_active_at: string;
  revoked_at: string | null;
  revoked_reason: string | null;
}

export interface AuthContext {
  user: UserRow;
  session: SessionRow;
  member: {
    id: string;
    role: "owner" | "admin" | "member" | "restricted";
    status: "active" | "invited" | "suspended";
  } | null;
  admin: { id: string; status: "active" | "disabled" } | null;
}

export interface DeviceRow {
  id: string;
  member_id: string;
  name: string;
  os: string;
  model: string | null;
  current_key_id: string | null;
  registered_at: string;
  last_active_at: string | null;
  status: "active" | "revoked";
  revoked_at: string | null;
}

export function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const token = match?.[1]?.trim();
  return token ? token : null;
}

interface SessionJoinRow extends SessionRow {
  email: string;
  display_name: string;
  user_status: "active" | "disabled";
  member_id: string | null;
  member_role: "owner" | "admin" | "member" | "restricted" | null;
  member_status: "active" | "invited" | "suspended" | null;
  admin_id: string | null;
  admin_status: "active" | "disabled" | null;
}

const TOUCH_INTERVAL_MS = 60_000;

export async function authenticate(
  request: Request,
  env: CoreApiEnv,
  now: () => Date,
): Promise<AuthContext | null> {
  const token = bearerToken(request);
  if (!token) return null;
  const db = env.KINOVA_DB;
  if (!db) throw new ApiError(503, "database_unavailable", "The database binding is not configured.");
  const tokenHash = await sha256Hex(token);
  const row = await queryFirst<SessionJoinRow>(
    db,
    `SELECT s.id, s.user_id, s.device_id, s.device_label, s.ip, s.user_agent,
            s.access_expires_at, s.refresh_expires_at, s.created_at, s.last_active_at,
            s.revoked_at, s.revoked_reason,
            u.email, u.display_name, u.status AS user_status,
            fm.id AS member_id, fm.role AS member_role, fm.status AS member_status,
            aa.id AS admin_id, aa.status AS admin_status
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN family_members fm ON fm.user_id = u.id
       LEFT JOIN admin_accounts aa ON aa.user_id = u.id
      WHERE s.access_token_hash = ?`,
    tokenHash,
  );
  if (!row) return null;
  if (row.revoked_at) {
    throw new ApiError(401, "session_revoked", "This session was revoked.");
  }
  if (row.access_expires_at <= now().toISOString()) {
    throw new ApiError(401, "session_expired", "The access token expired.");
  }
  if (row.user_status !== "active") {
    throw new ApiError(401, "account_disabled", "This account is disabled.");
  }

  const lastActive = new Date(row.last_active_at).getTime();
  if (now().getTime() - lastActive > TOUCH_INTERVAL_MS) {
    const timestamp = now().toISOString();
    try {
      await execute(db, "UPDATE sessions SET last_active_at = ? WHERE id = ?", timestamp, row.id);
      if (row.member_id) {
        await execute(
          db,
          "UPDATE family_members SET last_active_at = ? WHERE id = ?",
          timestamp,
          row.member_id,
        );
      }
    } catch {
      // Session activity timestamps are best-effort and must not fail the request.
    }
  }

  return {
    user: {
      id: row.user_id,
      email: row.email,
      display_name: row.display_name,
      password_hash: "",
      password_salt: "",
      password_iterations: 0,
      status: row.user_status,
      created_at: "",
      updated_at: "",
    },
    session: {
      id: row.id,
      user_id: row.user_id,
      device_id: row.device_id,
      device_label: row.device_label,
      ip: row.ip,
      user_agent: row.user_agent,
      access_expires_at: row.access_expires_at,
      refresh_expires_at: row.refresh_expires_at,
      created_at: row.created_at,
      last_active_at: row.last_active_at,
      revoked_at: row.revoked_at,
      revoked_reason: row.revoked_reason,
    },
    member: row.member_id
      ? {
          id: row.member_id,
          role: row.member_role ?? "member",
          status: row.member_status ?? "suspended",
        }
      : null,
    admin: row.admin_id ? { id: row.admin_id, status: row.admin_status ?? "disabled" } : null,
  };
}

export async function requireAuth(
  request: Request,
  env: CoreApiEnv,
  now: () => Date,
): Promise<AuthContext> {
  const context = await authenticate(request, env, now);
  if (!context) {
    throw new ApiError(401, "unauthorized", "A valid access token is required.");
  }
  return context;
}

export function requireAdmin(context: AuthContext): { id: string } {
  if (!context.admin || context.admin.status !== "active") {
    throw new ApiError(403, "forbidden", "Administrator permission is required.");
  }
  return context.admin;
}

export function requireActiveMember(context: AuthContext): {
  id: string;
  role: "owner" | "admin" | "member" | "restricted";
} {
  if (!context.member || context.member.status !== "active") {
    throw new ApiError(403, "forbidden", "An active family membership is required.");
  }
  return { id: context.member.id, role: context.member.role };
}

export async function requireDevice(
  request: Request,
  env: CoreApiEnv,
  auth: AuthContext,
  now: () => Date,
): Promise<DeviceRow> {
  const deviceId = request.headers.get("x-kinova-device")?.trim();
  if (!deviceId) {
    throw new ApiError(400, "device_required", "The x-kinova-device header is required.");
  }
  const db = env.KINOVA_DB!;
  const device = await queryFirst<DeviceRow>(
    db,
    `SELECT id, member_id, name, os, model, current_key_id, registered_at, last_active_at, status, revoked_at
       FROM devices WHERE id = ?`,
    deviceId,
  );
  if (!device) {
    throw new ApiError(404, "device_not_found", "The device was not found.");
  }
  if (auth.member && device.member_id !== auth.member.id) {
    throw new ApiError(403, "forbidden", "The device does not belong to this account.");
  }
  if (device.status !== "active") {
    throw new ApiError(403, "device_revoked", "This device was revoked.");
  }
  const lastActive = device.last_active_at ? new Date(device.last_active_at).getTime() : 0;
  if (now().getTime() - lastActive > TOUCH_INTERVAL_MS) {
    try {
      await execute(db, "UPDATE devices SET last_active_at = ? WHERE id = ?", now().toISOString(), device.id);
    } catch {
      // best-effort
    }
  }
  return device;
}

export async function requireReauth(
  request: Request,
  env: CoreApiEnv,
  auth: AuthContext,
  now: () => Date,
): Promise<void> {
  const token = request.headers.get("x-kinova-reauth")?.trim();
  if (!token) {
    throw new ApiError(403, "reauth_required", "Re-authentication is required for this operation.");
  }
  const db = env.KINOVA_DB!;
  const hash = await sha256Hex(token);
  const row = await queryFirst<{
    id: string;
    user_id: string;
    session_id: string;
    expires_at: string;
    used_at: string | null;
  }>(db, "SELECT id, user_id, session_id, expires_at, used_at FROM reauth_tokens WHERE token_hash = ?", hash);
  if (!row || row.user_id !== auth.user.id || row.session_id !== auth.session.id) {
    throw new ApiError(403, "reauth_invalid", "The re-authentication token is not valid for this session.");
  }
  if (row.used_at) {
    throw new ApiError(403, "reauth_used", "The re-authentication token was already used.");
  }
  if (row.expires_at <= now().toISOString()) {
    throw new ApiError(403, "reauth_expired", "The re-authentication token expired.");
  }
  await execute(db, "UPDATE reauth_tokens SET used_at = ? WHERE id = ?", now().toISOString(), row.id);
}

export interface IssuedSession {
  sessionId: string;
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: string;
  refreshExpiresAt: string;
}

export function accessTtlSeconds(env: CoreApiEnv): number {
  return parseIntEnv(env.KINOVA_ACCESS_TTL_SECONDS, 1800);
}

export function refreshTtlSeconds(env: CoreApiEnv): number {
  return parseIntEnv(env.KINOVA_REFRESH_TTL_SECONDS, 2_592_000);
}

export async function createSession(
  env: CoreApiEnv,
  input: {
    userId: string;
    deviceId?: string | null;
    deviceLabel: string;
    ip?: string | null;
    userAgent?: string | null;
  },
  now: () => Date,
): Promise<IssuedSession> {
  const db = env.KINOVA_DB!;
  const accessToken = `kva_${randomToken(32)}`;
  const refreshToken = `kvr_${randomToken(32)}`;
  const timestamp = now();
  const accessExpiresAt = new Date(
    timestamp.getTime() + accessTtlSeconds(env) * 1000,
  ).toISOString();
  const refreshExpiresAt = new Date(
    timestamp.getTime() + refreshTtlSeconds(env) * 1000,
  ).toISOString();
  const sessionId = crypto.randomUUID();
  await execute(
    db,
    `INSERT INTO sessions
       (id, user_id, device_id, device_label, ip, user_agent, access_token_hash, refresh_token_hash,
        access_expires_at, refresh_expires_at, created_at, last_active_at, revoked_at, revoked_reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
    sessionId,
    input.userId,
    input.deviceId ?? null,
    input.deviceLabel.slice(0, 120),
    input.ip ?? null,
    input.userAgent ?? null,
    await sha256Hex(accessToken),
    await sha256Hex(refreshToken),
    accessExpiresAt,
    refreshExpiresAt,
    timestamp.toISOString(),
    timestamp.toISOString(),
  );
  return { sessionId, accessToken, refreshToken, accessExpiresAt, refreshExpiresAt };
}

export async function rotateSession(
  env: CoreApiEnv,
  refreshToken: string,
  now: () => Date,
): Promise<{ session: SessionRow; issued: IssuedSession }> {
  const db = env.KINOVA_DB!;
  const hash = await sha256Hex(refreshToken);
  const row = await queryFirst<SessionRow & { user_status: "active" | "disabled" }>(
    db,
    `SELECT s.id, s.user_id, s.device_id, s.device_label, s.ip, s.user_agent,
            s.access_expires_at, s.refresh_expires_at, s.created_at, s.last_active_at,
            s.revoked_at, s.revoked_reason, u.status AS user_status
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.refresh_token_hash = ?`,
    hash,
  );
  if (!row) {
    throw new ApiError(401, "invalid_refresh_token", "The refresh token is not valid.");
  }
  if (row.revoked_at) {
    throw new ApiError(401, "session_revoked", "This session was revoked.");
  }
  if (row.refresh_expires_at <= now().toISOString()) {
    throw new ApiError(401, "refresh_expired", "The refresh token expired. Sign in again.");
  }
  if (row.user_status !== "active") {
    throw new ApiError(401, "account_disabled", "This account is disabled.");
  }
  const accessToken = `kva_${randomToken(32)}`;
  const newRefreshToken = `kvr_${randomToken(32)}`;
  const timestamp = now();
  const accessExpiresAt = new Date(
    timestamp.getTime() + accessTtlSeconds(env) * 1000,
  ).toISOString();
  const refreshExpiresAt = new Date(
    timestamp.getTime() + refreshTtlSeconds(env) * 1000,
  ).toISOString();
  await execute(
    db,
    `UPDATE sessions SET access_token_hash = ?, refresh_token_hash = ?,
       access_expires_at = ?, refresh_expires_at = ?, last_active_at = ?
     WHERE id = ?`,
    await sha256Hex(accessToken),
    await sha256Hex(newRefreshToken),
    accessExpiresAt,
    refreshExpiresAt,
    timestamp.toISOString(),
    row.id,
  );
  return {
    session: { ...row, access_expires_at: accessExpiresAt, refresh_expires_at: refreshExpiresAt },
    issued: {
      sessionId: row.id,
      accessToken,
      refreshToken: newRefreshToken,
      accessExpiresAt,
      refreshExpiresAt,
    },
  };
}

export async function revokeSession(
  db: D1Database,
  sessionId: string,
  reason: string,
  now: () => Date,
): Promise<void> {
  await execute(
    db,
    "UPDATE sessions SET revoked_at = ?, revoked_reason = ? WHERE id = ? AND revoked_at IS NULL",
    now().toISOString(),
    reason,
    sessionId,
  );
}

export async function revokeSessionByRefreshToken(
  db: D1Database,
  refreshToken: string,
  reason: string,
  now: () => Date,
): Promise<{
  revoked: boolean;
  sessionId: string | null;
  userId: string | null;
  memberId: string | null;
  adminId: string | null;
}> {
  const hash = await sha256Hex(refreshToken);
  const row = await queryFirst<{
    id: string;
    user_id: string;
    member_id: string | null;
    admin_id: string | null;
  }>(
    db,
    `SELECT s.id, s.user_id, fm.id AS member_id, aa.id AS admin_id
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN family_members fm ON fm.user_id = u.id
       LEFT JOIN admin_accounts aa ON aa.user_id = u.id
      WHERE s.refresh_token_hash = ? AND s.revoked_at IS NULL`,
    hash,
  );
  if (!row) {
    return { revoked: false, sessionId: null, userId: null, memberId: null, adminId: null };
  }
  await revokeSession(db, row.id, reason, now);
  return {
    revoked: true,
    sessionId: row.id,
    userId: row.user_id,
    memberId: row.member_id,
    adminId: row.admin_id,
  };
}
