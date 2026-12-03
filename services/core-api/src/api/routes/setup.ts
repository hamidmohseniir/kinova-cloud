import { batch, execute, queryFirst, statement } from "../db.js";
import { appendAudit } from "../audit.js";
import type { CoreApiEnv } from "../../version.js";
import {
  ApiError,
  clientIp,
  constantTimeEqualStrings,
  nowIso,
  normalizeEmail,
  randomToken,
  readJsonBody,
  refreshCookieHeader,
  requireDb,
  requireEmail,
  requirePassword,
  requireString,
  sha256Hex,
  success,
  userAgent,
  withSetCookie,
} from "../http.js";
import { hitRateLimit } from "../rate-limit.js";
import { hashPassword } from "../password.js";
import { createSession, refreshTtlSeconds } from "../auth.js";
import type { RouteContext } from "../router.js";
import { newId } from "../db.js";

interface SetupStatusRow {
  user_count: number;
}

export async function setupStatus(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const row = await queryFirst<SetupStatusRow>(db, "SELECT COUNT(*) AS user_count FROM users");
  const completed = Number(row?.user_count ?? 0) > 0;
  const expiresAt = ctx.env.KINOVA_BOOTSTRAP_EXPIRES_AT ?? null;
  const tokenConfigured = Boolean(ctx.env.KINOVA_BOOTSTRAP_TOKEN_HASH);
  const expired = expiresAt !== null && expiresAt <= nowIso(ctx.now);
  return success({
    setupCompleted: completed,
    bootstrapConfigured: tokenConfigured && !expired,
    bootstrapExpiresAt: expiresAt,
  });
}

const PUBLIC_ID_PREFIX = "kin_";

function canonicalApiBase(env: CoreApiEnv): string | null {
  const raw = env.KINOVA_PUBLIC_API_URL?.trim();
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.search || parsed.hash) return null;
  if (parsed.pathname !== "/" && parsed.pathname !== "") return null;
  return parsed.origin;
}

/**
 * Public discovery: stable installation identity plus capability metadata.
 * It never includes tokens, credentials, storage details, or account ids.
 */
export async function publicConfig(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const timestamp = nowIso(ctx.now);
  await execute(
    db,
    "INSERT OR IGNORE INTO installation_identity (singleton, public_id, created_at) VALUES (1, ?, ?)",
    `${PUBLIC_ID_PREFIX}${randomToken(16)}`,
    timestamp,
  );
  const identity = await queryFirst<{ public_id: string }>(
    db,
    "SELECT public_id FROM installation_identity WHERE singleton = 1",
  );
  const row = await queryFirst<SetupStatusRow>(db, "SELECT COUNT(*) AS user_count FROM users");
  const setupCompleted = Number(row?.user_count ?? 0) > 0;
  return success({
    schemaVersion: 1,
    installationId: identity?.public_id ?? null,
    apiVersion: "v1",
    apiBaseUrl: canonicalApiBase(ctx.env),
    environment: ctx.env.KINOVA_ENVIRONMENT ?? "production",
    setup: { completed: setupCompleted },
    capabilities: {
      messaging: true,
      files: true,
      backups: true,
      audit: true,
      adminContentAccess: true,
      e2ee: true,
      directUpload: false,
      scheduledJobs: false,
    },
    auth: {
      login: true,
      refreshCookie: true,
      reauth: true,
      deviceHeader: true,
    },
  });
}

export async function setupBootstrap(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const ip = clientIp(ctx.request);
  const limit = await hitRateLimit(db, `setup:${ip ?? "unknown"}`, 5, 900, ctx.now);
  if (!limit.allowed) {
    throw new ApiError(429, "rate_limited", "Too many setup attempts. Try again later.", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  const existing = await queryFirst<SetupStatusRow>(db, "SELECT COUNT(*) AS user_count FROM users");
  if (Number(existing?.user_count ?? 0) > 0) {
    throw new ApiError(409, "setup_completed", "Initial setup was already completed.");
  }
  const expectedHash = ctx.env.KINOVA_BOOTSTRAP_TOKEN_HASH;
  if (!expectedHash) {
    throw new ApiError(
      503,
      "setup_unavailable",
      "No bootstrap token is configured for this deployment. Provide KINOVA_BOOTSTRAP_TOKEN_HASH through the installer.",
    );
  }
  const expiresAt = ctx.env.KINOVA_BOOTSTRAP_EXPIRES_AT;
  if (!expiresAt || expiresAt <= nowIso(ctx.now)) {
    throw new ApiError(403, "bootstrap_expired", "The bootstrap token expired. Generate a new one.");
  }

  const body = await readJsonBody(ctx.request);
  const token = requireString(body, "token", { minLength: 16, maxLength: 200, trim: false });
  const name = requireString(body, "name", { minLength: 2, maxLength: 120 });
  const email = requireEmail(body);
  const password = requirePassword(body);
  const deviceLabel =
    typeof body["deviceLabel"] === "string" && body["deviceLabel"].trim()
      ? body["deviceLabel"].trim().slice(0, 100)
      : "Setup browser";

  const providedHash = await sha256Hex(token);
  if (!(await constantTimeEqualStrings(providedHash, expectedHash.toLowerCase()))) {
    await appendAudit(
      db,
      {
        actorType: "anonymous",
        action: "setup.bootstrap",
        result: "denied",
        severity: "warning",
        ip,
        detail: { reason: "bootstrap_token_invalid" },
      },
      ctx.now,
    );
    throw new ApiError(403, "bootstrap_invalid", "The bootstrap token is not valid.");
  }

  const userId = newId();
  const memberId = newId();
  const adminId = newId();
  const timestamp = nowIso(ctx.now);
  const credentials = await hashPassword(password);

  await batch(db, [
    statement(
      db,
      `INSERT INTO users (id, email, display_name, password_hash, password_salt, password_iterations, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
      userId,
      normalizeEmail(email),
      name,
      credentials.hash,
      credentials.salt,
      credentials.iterations,
      timestamp,
      timestamp,
    ),
    statement(
      db,
      `INSERT INTO family_members (id, user_id, role, status, joined_at, last_active_at, note)
       VALUES (?, ?, 'owner', 'active', ?, ?, NULL)`,
      memberId,
      userId,
      timestamp,
      timestamp,
    ),
    statement(
      db,
      `INSERT INTO admin_accounts (id, user_id, status, created_at, last_login_at)
       VALUES (?, ?, 'active', ?, ?)`,
      adminId,
      userId,
      timestamp,
      timestamp,
    ),
    statement(
      db,
      "INSERT INTO used_bootstrap_tokens (id, token_hash, used_at, user_id) VALUES (?, ?, ?, ?)",
      newId(),
      providedHash,
      timestamp,
      userId,
    ),
  ]);

  const session = await createSession(
    ctx.env,
    {
      userId,
      deviceLabel,
      ip,
      userAgent: userAgent(ctx.request),
    },
    ctx.now,
  );

  await appendAudit(
    db,
    {
      actorType: "admin",
      actorId: adminId,
      action: "setup.bootstrap",
      targetType: "user",
      targetId: userId,
      result: "success",
      severity: "critical",
      ip,
      detail: { email: normalizeEmail(email) },
    },
    ctx.now,
  );

  return withSetCookie(
    success(
      {
        user: { id: userId, email: normalizeEmail(email), displayName: name },
        member: { id: memberId, role: "owner", status: "active" },
        admin: { id: adminId, status: "active" },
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
    ),
    refreshCookieHeader(ctx.request, session.refreshToken, refreshTtlSeconds(ctx.env)),
  );
}
