import { appendAudit } from "../audit.js";
import { requireActiveMember, requireAdmin, requireAuth, requireReauth } from "../auth.js";
import { execute, newId, queryAll, queryFirst } from "../db.js";
import { ApiError, nowIso, readJsonBody, requireString, success } from "../http.js";
import type { RouteContext } from "../router.js";
import { actorFor } from "./auth.js";

interface AdminKeyRow {
  id: string;
  admin_account_id: string;
  version: number;
  public_key: string;
  alg: string;
  status: "active" | "retired";
  created_at: string;
  retired_at: string | null;
}

function keyJson(row: AdminKeyRow) {
  return {
    id: row.id,
    version: Number(row.version),
    publicKey: row.public_key,
    alg: row.alg,
    status: row.status,
    createdAt: row.created_at,
    retiredAt: row.retired_at,
  };
}

function alarm(alg: string): "x25519" | "p256" {
  if (alg !== "x25519" && alg !== "p256") {
    throw new ApiError(400, "validation_error", "alg must be x25519 or p256.", { field: "alg" });
  }
  return alg;
}

const PUBLIC_KEY_PATTERN = /^[A-Za-z0-9+/=_-]{32,4096}$/;

export async function getAdminProfile(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const admin = requireAdmin(auth);
  const row = await queryFirst<{ created_at: string; last_login_at: string | null }>(
    db,
    "SELECT created_at, last_login_at FROM admin_accounts WHERE id = ?",
    admin.id,
  );
  const keys = await queryFirst<{ total: number }>(
    db,
    "SELECT COUNT(*) AS total FROM admin_key_versions WHERE admin_account_id = ? AND status = 'active'",
    admin.id,
  );
  return success({
    id: admin.id,
    email: auth.user.email,
    displayName: auth.user.display_name,
    memberId: auth.member?.id ?? null,
    memberRole: auth.member?.role ?? null,
    createdAt: row?.created_at ?? null,
    lastLoginAt: row?.last_login_at ?? null,
    activeKeyVersions: Number(keys?.total ?? 0),
  });
}

export async function listAdminKeys(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const admin = requireAdmin(auth);
  const rows = await queryAll<AdminKeyRow>(
    db,
    `SELECT id, admin_account_id, version, public_key, alg, status, created_at, retired_at
       FROM admin_key_versions WHERE admin_account_id = ? ORDER BY version DESC`,
    admin.id,
  );
  return success({ items: rows.map(keyJson) });
}

/**
 * Public administrator encryption keys. Every active family member needs these
 * to wrap managed-mode message keys, and public keys are not secret.
 */
export async function listPublicAdminKeys(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireActiveMember(auth);
  const rows = await queryAll<AdminKeyRow>(
    db,
    `SELECT id, admin_account_id, version, public_key, alg, status, created_at, retired_at
       FROM admin_key_versions WHERE status = 'active' ORDER BY version DESC`,
  );
  return success({
    items: rows.map((row) => ({
      id: row.id,
      version: Number(row.version),
      publicKey: row.public_key,
      alg: row.alg,
    })),
  });
}

export async function registerAdminKey(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const admin = requireAdmin(auth);
  const body = await readJsonBody(ctx.request);
  const publicKey = requireString(body, "publicKey", { minLength: 32, maxLength: 4096 });
  if (!PUBLIC_KEY_PATTERN.test(publicKey)) {
    throw new ApiError(400, "validation_error", "publicKey must be base64 or base64url encoded.", {
      field: "publicKey",
    });
  }
  const alg = alarm(requireString(body, "alg", { minLength: 5, maxLength: 10 }));
  const latest = await queryFirst<{ version: number }>(
    db,
    "SELECT MAX(version) AS version FROM admin_key_versions WHERE admin_account_id = ?",
    admin.id,
  );
  const version = Number(latest?.version ?? 0) + 1;
  const id = newId();
  const timestamp = nowIso(ctx.now);
  await execute(
    db,
    `INSERT INTO admin_key_versions
       (id, admin_account_id, version, public_key, alg, status, created_at, retired_at)
     VALUES (?, ?, ?, ?, ?, 'active', ?, NULL)`,
    id,
    admin.id,
    version,
    publicKey,
    alg,
    timestamp,
  );
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "admin.key_register",
      targetType: "admin_key",
      targetId: id,
      result: "success",
      severity: "warning",
      detail: { version, alg },
    },
    ctx.now,
  );
  const row = await queryFirst<AdminKeyRow>(
    db,
    "SELECT id, admin_account_id, version, public_key, alg, status, created_at, retired_at FROM admin_key_versions WHERE id = ?",
    id,
  );
  return success(row ? keyJson(row) : null, undefined, 201);
}

export async function retireAdminKey(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const admin = requireAdmin(auth);
  await requireReauth(ctx.request, ctx.env, auth, ctx.now);
  const id = ctx.params["id"] ?? "";
  const body = await readJsonBody(ctx.request);
  const reason = requireString(body, "reason", { minLength: 10, maxLength: 500 });
  const row = await queryFirst<AdminKeyRow>(
    db,
    "SELECT id, admin_account_id, version, public_key, alg, status, created_at, retired_at FROM admin_key_versions WHERE id = ? AND admin_account_id = ?",
    id,
    admin.id,
  );
  if (!row) throw new ApiError(404, "not_found", "The administrator key was not found.");
  if (row.status === "retired") return success({ retired: true });
  const others = await queryFirst<{ total: number }>(
    db,
    "SELECT COUNT(*) AS total FROM admin_key_versions WHERE admin_account_id = ? AND status = 'active' AND id <> ?",
    admin.id,
    id,
  );
  if (Number(others?.total ?? 0) === 0) {
    throw new ApiError(
      409,
      "last_admin_key",
      "Register a replacement administrator key before retiring the last active one.",
    );
  }
  await execute(
    db,
    "UPDATE admin_key_versions SET status = 'retired', retired_at = ? WHERE id = ?",
    nowIso(ctx.now),
    id,
  );
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "admin.key_retire",
      targetType: "admin_key",
      targetId: id,
      result: "success",
      severity: "critical",
      detail: { version: row.version, reason },
    },
    ctx.now,
  );
  return success({ retired: true });
}

export async function recordKeyRecovery(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const admin = requireAdmin(auth);
  const id = ctx.params["id"] ?? "";
  const key = await queryFirst<{ id: string }>(
    db,
    "SELECT id FROM admin_key_versions WHERE id = ? AND admin_account_id = ?",
    id,
    admin.id,
  );
  if (!key) throw new ApiError(404, "not_found", "The administrator key was not found.");
  const body = await readJsonBody(ctx.request);
  const location = requireString(body, "location", { minLength: 3, maxLength: 200 });
  const note = typeof body["note"] === "string" ? body["note"].slice(0, 500) : null;
  const recordId = newId();
  await execute(
    db,
    `INSERT INTO key_recovery_records
       (id, admin_key_version_id, status, location, note, created_at, last_verified_at)
     VALUES (?, ?, 'recorded', ?, ?, ?, NULL)`,
    recordId,
    id,
    location,
    note,
    nowIso(ctx.now),
  );
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "admin.key_recovery_record",
      targetType: "admin_key",
      targetId: id,
      result: "success",
      severity: "warning",
      detail: { location },
    },
    ctx.now,
  );
  return success({ id: recordId, status: "recorded", location }, undefined, 201);
}

export async function listKeyRecovery(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const admin = requireAdmin(auth);
  const id = ctx.params["id"] ?? "";
  const key = await queryFirst<{ id: string }>(
    db,
    "SELECT id FROM admin_key_versions WHERE id = ? AND admin_account_id = ?",
    id,
    admin.id,
  );
  if (!key) throw new ApiError(404, "not_found", "The administrator key was not found.");
  const rows = await queryAll<{
    id: string;
    status: string;
    location: string;
    note: string | null;
    created_at: string;
    last_verified_at: string | null;
  }>(
    db,
    `SELECT id, status, location, note, created_at, last_verified_at
       FROM key_recovery_records WHERE admin_key_version_id = ? ORDER BY created_at DESC`,
    id,
  );
  return success({
    items: rows.map((row) => ({
      id: row.id,
      status: row.status,
      location: row.location,
      note: row.note,
      createdAt: row.created_at,
      lastVerifiedAt: row.last_verified_at,
    })),
  });
}
