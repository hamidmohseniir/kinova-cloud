import { appendAudit } from "../audit.js";
import { requireActiveMember, requireAuth, requireReauth } from "../auth.js";
import { batch, execute, newId, queryAll, queryFirst, statement } from "../db.js";
import {
  ApiError,
  clientIp,
  nowIso,
  readJsonBody,
  requireDb,
  requireString,
  success,
} from "../http.js";
import { parseDeviceInput } from "../device-input.js";
import { readSetting } from "../settings-catalog.js";
import type { RouteContext } from "../router.js";
import { actorFor } from "./auth.js";

interface DeviceListRow {
  id: string;
  member_id: string;
  member_name: string;
  name: string;
  os: string;
  model: string | null;
  key_alg: string | null;
  registered_at: string;
  last_active_at: string | null;
  status: "active" | "revoked";
  revoked_at: string | null;
  session_count: number;
}

const DEVICE_SELECT = `
  SELECT d.id, d.member_id, u.display_name AS member_name, d.name, d.os, d.model,
         dk.alg AS key_alg, d.registered_at, d.last_active_at, d.status, d.revoked_at,
         (SELECT COUNT(*) FROM sessions s
           WHERE s.device_id = d.id AND s.revoked_at IS NULL AND s.refresh_expires_at > ?) AS session_count
    FROM devices d
    JOIN family_members m ON m.id = d.member_id
    JOIN users u ON u.id = m.user_id
    LEFT JOIN device_keys dk ON dk.id = d.current_key_id`;

function deviceJson(row: DeviceListRow) {
  return {
    id: row.id,
    memberId: row.member_id,
    memberName: row.member_name,
    name: row.name,
    os: row.os,
    model: row.model,
    keyAlg: row.key_alg,
    registeredAt: row.registered_at,
    lastActiveAt: row.last_active_at,
    status: row.status,
    revokedAt: row.revoked_at,
    activeSessions: Number(row.session_count),
  };
}

export async function listDevices(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const member = requireActiveMember(auth);
  const isAdmin = Boolean(auth.admin && auth.admin.status === "active");
  const conditions: string[] = [];
  const params: (string | number)[] = [nowIso(ctx.now)];
  if (!isAdmin) {
    conditions.push("d.member_id = ?");
    params.push(member.id);
  }
  const status = ctx.url.searchParams.get("status");
  if (status) {
    if (status !== "active" && status !== "revoked") {
      throw new ApiError(400, "validation_error", "Unknown device status filter.");
    }
    conditions.push("d.status = ?");
    params.push(status);
  }
  const memberFilter = ctx.url.searchParams.get("memberId");
  if (memberFilter) {
    if (!isAdmin && memberFilter !== member.id) {
      throw new ApiError(403, "forbidden", "You can only list your own devices.");
    }
    conditions.push("d.member_id = ?");
    params.push(memberFilter);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const rows = await queryAll<DeviceListRow>(
    db,
    `${DEVICE_SELECT} ${where} ORDER BY d.registered_at DESC LIMIT 200`,
    ...params,
  );
  return success({ items: rows.map(deviceJson) });
}

export async function listMemberDevices(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const viewer = requireActiveMember(auth);
  const isAdmin = Boolean(auth.admin && auth.admin.status === "active");
  const memberId = ctx.params["id"] ?? "";
  if (!isAdmin && viewer.id !== memberId) {
    throw new ApiError(403, "forbidden", "You can only list your own devices.");
  }
  const exists = await queryFirst<{ id: string }>(db, "SELECT id FROM family_members WHERE id = ?", memberId);
  if (!exists) throw new ApiError(404, "not_found", "The member was not found.");
  const rows = await queryAll<DeviceListRow>(
    db,
    `${DEVICE_SELECT} WHERE d.member_id = ? ORDER BY d.registered_at DESC`,
    nowIso(ctx.now),
    memberId,
  );
  return success({ items: rows.map(deviceJson) });
}

export async function getDevice(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const member = requireActiveMember(auth);
  const isAdmin = Boolean(auth.admin && auth.admin.status === "active");
  const row = await queryFirst<DeviceListRow>(
    db,
    `${DEVICE_SELECT} WHERE d.id = ?`,
    nowIso(ctx.now),
    ctx.params["id"] ?? "",
  );
  if (!row || (!isAdmin && row.member_id !== member.id)) {
    throw new ApiError(404, "not_found", "The device was not found.");
  }
  return success(deviceJson(row));
}

export async function registerDevice(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const member = requireActiveMember(auth);
  const body = await readJsonBody(ctx.request);
  const input = parseDeviceInput(body);

  const maxDevicesValue = await readSetting(db, "devices.maxPerMember");
  const maxDevices = typeof maxDevicesValue === "number" ? maxDevicesValue : 5;
  const active = await queryFirst<{ total: number }>(
    db,
    "SELECT COUNT(*) AS total FROM devices WHERE member_id = ? AND status = 'active'",
    member.id,
  );
  if (Number(active?.total ?? 0) >= maxDevices) {
    throw new ApiError(409, "device_limit", "You reached the maximum number of devices.");
  }

  const deviceId = newId();
  const keyId = newId();
  const timestamp = nowIso(ctx.now);
  await batch(db, [
    statement(
      db,
      `INSERT INTO devices
         (id, member_id, name, os, model, current_key_id, registered_at, last_active_at, status, revoked_at, revoked_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', NULL, NULL)`,
      deviceId,
      member.id,
      input.name,
      input.os,
      input.model,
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
      input.publicKey,
      input.alg,
      timestamp,
    ),
  ]);
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "device.register",
      targetType: "device",
      targetId: deviceId,
      result: "success",
      ip: clientIp(ctx.request),
      detail: { memberId: member.id, alg: input.alg },
    },
    ctx.now,
  );
  const row = await queryFirst<DeviceListRow>(
    db,
    `${DEVICE_SELECT} WHERE d.id = ?`,
    nowIso(ctx.now),
    deviceId,
  );
  return success({ device: row ? deviceJson(row) : null }, undefined, 201);
}

export async function revokeDevice(ctx: RouteContext): Promise<Response> {
  const db = requireDb(ctx.env);
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  const member = requireActiveMember(auth);
  const isAdmin = Boolean(auth.admin && auth.admin.status === "active");
  await requireReauth(ctx.request, ctx.env, auth, ctx.now);
  const body = await readJsonBody(ctx.request);
  const reason = requireString(body, "reason", { minLength: 3, maxLength: 300 });

  const device = await queryFirst<{ id: string; member_id: string; status: string; name: string }>(
    db,
    "SELECT id, member_id, status, name FROM devices WHERE id = ?",
    ctx.params["id"] ?? "",
  );
  if (!device || (!isAdmin && device.member_id !== member.id)) {
    throw new ApiError(404, "not_found", "The device was not found.");
  }
  if (device.status !== "active") {
    throw new ApiError(409, "device_already_revoked", "This device is already revoked.");
  }
  const timestamp = nowIso(ctx.now);
  await execute(
    db,
    `UPDATE devices SET status = 'revoked', revoked_at = ?, revoked_by_user_id = ? WHERE id = ?`,
    timestamp,
    auth.user.id,
    device.id,
  );
  await execute(
    db,
    `UPDATE sessions SET revoked_at = ?, revoked_reason = 'device_revoked' WHERE device_id = ? AND revoked_at IS NULL`,
    timestamp,
    device.id,
  );
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "device.revoke",
      targetType: "device",
      targetId: device.id,
      result: "success",
      severity: "critical",
      ip: clientIp(ctx.request),
      detail: { reason, deviceName: device.name, memberId: device.member_id },
    },
    ctx.now,
  );
  return success({ revoked: true, deviceId: device.id, revokedSessions: true });
}
