import { appendAudit } from "../audit.js";
import {
  bearerToken,
  createSession,
  refreshTtlSeconds,
  requireAuth,
  revokeSession as revokeSessionRow,
  revokeSessionByRefreshToken,
  rotateSession,
  type AuthContext,
  type UserRow,
} from "../auth.js";
import { execute, newId, queryAll, queryFirst } from "../db.js";
import {
  ApiError,
  assertTrustedOrigin,
  clearRefreshCookieHeader,
  clientIp,
  nowIso,
  pagination,
  randomToken,
  readCookie,
  readJsonBody,
  REFRESH_COOKIE,
  refreshCookieHeader,
  requireDb,
  requireEmail,
  requireString,
  sha256Hex,
  success,
  userAgent,
  withSetCookie,
} from "../http.js";
import { verifyPassword } from "../password.js";
import { clearRateLimit, hitRateLimit, incrementRateLimit, peekRateLimit } from "../rate-limit.js";
import { readSetting } from "../settings-catalog.js";
import type { RouteContext } from "../router.js";

const LOGIN_WINDOW_SECONDS = 900;
const MAX_EMAIL_FAILURES_DEFAULT = 8;
const MAX_IP_FAILURES = 30;

interface MemberJoin {
  id: string;
  role: "owner" | "admin" | "member" | "restricted";
  status: "active" | "invited" | "suspended";
  joined_at: string;
}

interface AdminJoin {
  id: string;
  status: "active" | "disabled";
}

function publicUser(user: {
  id: string;
  email: string;
  display_name: string;
  status: string;
}) {
  return { id: user.id, email: user.email, displayName: user.display_name, status: user.status };
}

export function actorFor(auth: AuthContext): {
  actorType: "admin" | "member";
  actorId: string;
} {
  if (auth.admin) return { actorType: "admin", actorId: auth.admin.id };
  if (auth.member) return { actorType: "member", actorId: auth.member.id };
  return { actorType: "member", actorId: auth.user.id };
}

async function failedLoginLimit(db: D1Database): Promise<number> {
  const value = await readSetting(db, "security.failedLoginLimit");
  return typeof value === "number" ? value : MAX_EMAIL_FAILURES_DEFAULT;
}

export async function login(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const ip = clientIp(ctx.request);
  const body = await readJsonBody(ctx.request);
  const email = requireEmail(body);
  const password = requireString(body, "password", { maxLength: 256, trim: false });
  const deviceLabel =
    typeof body["deviceLabel"] === "string" && body["deviceLabel"].trim()
      ? body["deviceLabel"].trim().slice(0, 100)
      : (userAgent(ctx.request)?.slice(0, 100) ?? "Unknown device");

  const emailFailureKey = `login-fail:email:${email}`;
  const ipFailureKey = `login-fail:ip:${ip ?? "unknown"}`;
  const limit = await failedLoginLimit(db);
  if ((await peekRateLimit(db, emailFailureKey, LOGIN_WINDOW_SECONDS, ctx.now)) >= limit) {
    throw new ApiError(429, "rate_limited", "Too many failed sign-in attempts for this account.", {
      retryAfterSeconds: LOGIN_WINDOW_SECONDS,
    });
  }
  if ((await peekRateLimit(db, ipFailureKey, LOGIN_WINDOW_SECONDS, ctx.now)) >= MAX_IP_FAILURES) {
    throw new ApiError(429, "rate_limited", "Too many failed sign-in attempts from this address.", {
      retryAfterSeconds: LOGIN_WINDOW_SECONDS,
    });
  }

  const user = await queryFirst<UserRow>(db, "SELECT * FROM users WHERE email = ?", email);
  const valid = user ? await verifyPassword(password, {
    hash: user.password_hash,
    salt: user.password_salt,
    iterations: user.password_iterations,
  }) : false;

  if (!user || !valid) {
    await Promise.all([
      incrementRateLimit(db, emailFailureKey, LOGIN_WINDOW_SECONDS, ctx.now),
      incrementRateLimit(db, ipFailureKey, LOGIN_WINDOW_SECONDS, ctx.now),
    ]);
    await execute(
      db,
      `INSERT INTO login_history (id, user_id, email, at, ip, user_agent, result, note)
       VALUES (?, ?, ?, ?, ?, ?, 'failed', 'invalid_credentials')`,
      newId(),
      user?.id ?? null,
      email,
      nowIso(ctx.now),
      ip,
      userAgent(ctx.request),
    );
    await appendAudit(
      db,
      {
        actorType: "anonymous",
        action: "auth.login",
        targetType: "user",
        targetId: user?.id ?? null,
        result: "denied",
        severity: "warning",
        ip,
        detail: { email },
      },
      ctx.now,
    );
    throw new ApiError(401, "invalid_credentials", "Email or password is incorrect.");
  }

  if (user.status !== "active") {
    throw new ApiError(403, "account_disabled", "This account is disabled.");
  }

  await clearRateLimit(db, emailFailureKey, ctx.now);
  const session = await createSession(
    ctx.env,
    { userId: user.id, deviceLabel, ip, userAgent: userAgent(ctx.request) },
    ctx.now,
  );

  const member = await queryFirst<MemberJoin>(
    db,
    "SELECT id, role, status, joined_at FROM family_members WHERE user_id = ?",
    user.id,
  );
  const admin = await queryFirst<AdminJoin>(
    db,
    "SELECT id, status FROM admin_accounts WHERE user_id = ?",
    user.id,
  );
  await execute(
    db,
    `INSERT INTO login_history (id, user_id, email, at, ip, user_agent, result, note)
     VALUES (?, ?, ?, ?, ?, ?, 'success', NULL)`,
    newId(),
    user.id,
    email,
    nowIso(ctx.now),
    ip,
    userAgent(ctx.request),
  );
  if (admin) {
    await execute(db, "UPDATE admin_accounts SET last_login_at = ? WHERE id = ?", nowIso(ctx.now), admin.id);
  }
  await appendAudit(
    db,
    {
      actorType: admin ? "admin" : "member",
      actorId: admin?.id ?? member?.id ?? user.id,
      action: "auth.login",
      targetType: "user",
      targetId: user.id,
      result: "success",
      ip,
      detail: { sessionId: session.sessionId },
    },
    ctx.now,
  );

  return withSetCookie(
    success({
      user: publicUser(user),
      member: member
        ? { id: member.id, role: member.role, status: member.status, joinedAt: member.joined_at }
        : null,
      admin: admin ? { id: admin.id, status: admin.status } : null,
      session: {
        id: session.sessionId,
        accessToken: session.accessToken,
        refreshToken: session.refreshToken,
        accessExpiresAt: session.accessExpiresAt,
        refreshExpiresAt: session.refreshExpiresAt,
      },
    }),
    refreshCookieHeader(ctx.request, session.refreshToken, refreshTtlSeconds(ctx.env)),
  );
}

export async function refresh(ctx: RouteContext): Promise<Response> {
  requireDb(ctx.env);
  const body = await readJsonBody(ctx.request);
  const rawToken = body["refreshToken"];
  const bodyToken = typeof rawToken === "string" ? rawToken.trim() : "";
  let token: string;
  if (bodyToken) {
    token = requireString(body, "refreshToken", { minLength: 16, maxLength: 200, trim: false });
  } else {
    const cookieToken = readCookie(ctx.request, REFRESH_COOKIE);
    if (!cookieToken) {
      throw new ApiError(401, "invalid_refresh_token", "The refresh token is not valid.");
    }
    assertTrustedOrigin(ctx.request, ctx.env);
    token = cookieToken;
  }
  const { issued } = await rotateSession(ctx.env, token, ctx.now);
  return withSetCookie(
    success({
      session: {
        id: issued.sessionId,
        accessToken: issued.accessToken,
        refreshToken: issued.refreshToken,
        accessExpiresAt: issued.accessExpiresAt,
        refreshExpiresAt: issued.refreshExpiresAt,
      },
    }),
    refreshCookieHeader(ctx.request, issued.refreshToken, refreshTtlSeconds(ctx.env)),
  );
}

export async function logout(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const token = bearerToken(ctx.request);
  let revoked = false;
  if (token) {
    const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
    await revokeSessionRow(db, auth.session.id, "logout", ctx.now);
    revoked = true;
    const actor = actorFor(auth);
    await appendAudit(
      db,
      { ...actor, action: "auth.logout", targetType: "session", targetId: auth.session.id, result: "success" },
      ctx.now,
    );
  } else {
    const cookieToken = readCookie(ctx.request, REFRESH_COOKIE);
    if (!cookieToken) {
      throw new ApiError(401, "unauthorized", "A valid access token is required.");
    }
    assertTrustedOrigin(ctx.request, ctx.env);
    const outcome = await revokeSessionByRefreshToken(db, cookieToken, "logout", ctx.now);
    revoked = outcome.revoked;
    if (outcome.revoked && outcome.sessionId) {
      await appendAudit(
        db,
        {
          actorType: outcome.adminId ? "admin" : outcome.memberId ? "member" : "anonymous",
          actorId: outcome.adminId ?? outcome.memberId ?? outcome.userId,
          action: "auth.logout",
          targetType: "session",
          targetId: outcome.sessionId,
          result: "success",
        },
        ctx.now,
      );
    }
  }
  return withSetCookie(success({ revoked }), clearRefreshCookieHeader(ctx.request));
}

export async function logoutAll(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const timestamp = nowIso(ctx.now);
  await execute(
    db,
    "UPDATE sessions SET revoked_at = ?, revoked_reason = 'logout_all' WHERE user_id = ? AND revoked_at IS NULL",
    timestamp,
    auth.user.id,
  );
  const actor = actorFor(auth);
  await appendAudit(
    db,
    {
      ...actor,
      action: "auth.logout_all",
      targetType: "user",
      targetId: auth.user.id,
      result: "success",
      severity: "warning",
    },
    ctx.now,
  );
  return withSetCookie(success({ revoked: true }), clearRefreshCookieHeader(ctx.request));
}

export async function me(ctx: RouteContext): Promise<Response> {
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const db = requireDb(ctx.env);
  const member = await queryFirst<MemberJoin & { last_active_at: string | null; note: string | null }>(
    db,
    "SELECT id, role, status, joined_at, last_active_at, note FROM family_members WHERE user_id = ?",
    auth.user.id,
  );
  const admin = await queryFirst<AdminJoin & { created_at: string; last_login_at: string | null }>(
    db,
    "SELECT id, status, created_at, last_login_at FROM admin_accounts WHERE user_id = ?",
    auth.user.id,
  );
  return success({
    user: publicUser(auth.user),
    member: member
      ? {
          id: member.id,
          role: member.role,
          status: member.status,
          joinedAt: member.joined_at,
          lastActiveAt: member.last_active_at,
          note: member.note,
        }
      : null,
    admin: admin
      ? { id: admin.id, status: admin.status, createdAt: admin.created_at, lastLoginAt: admin.last_login_at }
      : null,
    session: {
      id: auth.session.id,
      deviceLabel: auth.session.device_label,
      createdAt: auth.session.created_at,
      lastActiveAt: auth.session.last_active_at,
    },
  });
}

interface SessionListRow {
  id: string;
  device_label: string;
  ip: string | null;
  created_at: string;
  last_active_at: string;
  access_expires_at: string;
}

export async function listSessions(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const rows = await queryAll<SessionListRow>(
    db,
    `SELECT id, device_label, ip, created_at, last_active_at, access_expires_at
       FROM sessions
      WHERE user_id = ? AND revoked_at IS NULL AND refresh_expires_at > ?
      ORDER BY last_active_at DESC`,
    auth.user.id,
    nowIso(ctx.now),
  );
  return success({
    items: rows.map((row) => ({
      id: row.id,
      deviceLabel: row.device_label,
      ip: row.ip,
      createdAt: row.created_at,
      lastActiveAt: row.last_active_at,
      accessExpiresAt: row.access_expires_at,
      current: row.id === auth.session.id,
    })),
  });
}

export async function revokeSession(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const sessionId = ctx.params["id"] ?? "";
  const target = await queryFirst<{ id: string }>(
    db,
    "SELECT id FROM sessions WHERE id = ? AND user_id = ?",
    sessionId,
    auth.user.id,
  );
  if (!target) throw new ApiError(404, "not_found", "The session was not found.");
  await revokeSessionRow(db, target.id, "revoked_by_user", ctx.now);
  const actor = actorFor(auth);
  await appendAudit(
    db,
    {
      ...actor,
      action: "auth.session_revoke",
      targetType: "session",
      targetId: target.id,
      result: "success",
      severity: "warning",
    },
    ctx.now,
  );
  return success({ revoked: true });
}

interface LoginHistoryRow {
  id: string;
  at: string;
  ip: string | null;
  user_agent: string | null;
  result: "success" | "failed";
  note: string | null;
}

export async function loginHistory(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const page = pagination(ctx.url, 20, 100);
  const total = await queryFirst<{ total: number }>(
    db,
    "SELECT COUNT(*) AS total FROM login_history WHERE user_id = ?",
    auth.user.id,
  );
  const rows = await queryAll<LoginHistoryRow>(
    db,
    `SELECT id, at, ip, user_agent, result, note
       FROM login_history WHERE user_id = ?
      ORDER BY at DESC LIMIT ? OFFSET ?`,
    auth.user.id,
    page.pageSize,
    page.offset,
  );
  return success(
    {
      items: rows.map((row) => ({
        id: row.id,
        at: row.at,
        ip: row.ip,
        userAgent: row.user_agent,
        result: row.result,
        note: row.note,
      })),
    },
    { page: page.page, pageSize: page.pageSize, total: Number(total?.total ?? 0) },
  );
}

export async function reauth(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const ip = clientIp(ctx.request);
  const limit = await hitRateLimit(db, `reauth:${auth.user.id}`, 5, LOGIN_WINDOW_SECONDS, ctx.now);
  if (!limit.allowed) {
    throw new ApiError(429, "rate_limited", "Too many re-authentication attempts.", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }
  const body = await readJsonBody(ctx.request);
  const password = requireString(body, "password", { maxLength: 256, trim: false });
  const user = await queryFirst<UserRow>(db, "SELECT * FROM users WHERE id = ?", auth.user.id);
  const valid = user
    ? await verifyPassword(password, {
        hash: user.password_hash,
        salt: user.password_salt,
        iterations: user.password_iterations,
      })
    : false;
  const actor = actorFor(auth);
  if (!valid) {
    await appendAudit(
      db,
      { ...actor, action: "auth.reauthenticate", result: "denied", severity: "warning", ip },
      ctx.now,
    );
    throw new ApiError(401, "invalid_credentials", "The password is incorrect.");
  }
  const ttlMinutes = await readSetting(db, "security.reauthTtlMinutes");
  const ttl = typeof ttlMinutes === "number" ? ttlMinutes : 5;
  const token = `kar_${randomToken(32)}`;
  const expiresAt = new Date(ctx.now().getTime() + ttl * 60_000).toISOString();
  await execute(
    db,
    `INSERT INTO reauth_tokens (id, user_id, session_id, token_hash, created_at, expires_at, used_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL)`,
    newId(),
    auth.user.id,
    auth.session.id,
    await sha256Hex(token),
    nowIso(ctx.now),
    expiresAt,
  );
  await appendAudit(
    db,
    { ...actor, action: "auth.reauthenticate", result: "success", severity: "warning", ip },
    ctx.now,
  );
  return success({ reauthToken: token, expiresAt });
}
