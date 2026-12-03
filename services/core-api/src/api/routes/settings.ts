import { appendAudit } from "../audit.js";
import { requireAdmin, requireAuth, requireReauth } from "../auth.js";
import { execute, newId, queryAll, queryFirst } from "../db.js";
import { ApiError, nowIso, readJsonBody, success } from "../http.js";
import type { RouteContext } from "../router.js";
import { actorFor } from "./auth.js";
import {
  SETTINGS_CATALOG,
  ensureSettingsSeeded,
  settingDefinition,
  validateSettingValue,
  writeSetting,
} from "../settings-catalog.js";
import type { EncryptionMode } from "../types.js";

interface SettingRow {
  key: string;
  value_json: string;
  group_name: string;
  sensitive: number;
  updated_at: string;
  updated_by_user_id: string | null;
}

function parseValue(json: string): unknown {
  try {
    return JSON.parse(json) as unknown;
  } catch {
    return null;
  }
}

function settingJson(row: SettingRow) {
  const definition = settingDefinition(row.key);
  return {
    key: row.key,
    group: row.group_name,
    title: definition?.title ?? row.key,
    description: definition?.description ?? "",
    control: definition?.control ?? "text",
    options: definition?.options ?? null,
    min: definition?.min ?? null,
    max: definition?.max ?? null,
    unit: definition?.unit ?? null,
    sensitive: row.sensitive === 1,
    defaultValue: definition?.defaultValue ?? null,
    value: parseValue(row.value_json),
    updatedAt: row.updated_at,
    updatedByUserId: row.updated_by_user_id,
  };
}

export async function listSettings(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  await ensureSettingsSeeded(db, ctx.now);
  const rows = await queryAll<SettingRow>(
    db,
    `SELECT key, value_json, group_name, sensitive, updated_at, updated_by_user_id
       FROM system_settings ORDER BY group_name ASC, key ASC`,
  );
  const groups = new Map<string, ReturnType<typeof settingJson>[]>();
  for (const row of rows) {
    const bucket = groups.get(row.group_name) ?? [];
    bucket.push(settingJson(row));
    groups.set(row.group_name, bucket);
  }
  return success({
    items: rows.map((row) => settingJson(row)),
    groups: [...groups.entries()].map(([group, items]) => ({ group, items })),
    catalogVersion: SETTINGS_CATALOG.length,
  });
}

export async function updateSetting(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  const key = ctx.params["key"] ?? "";
  if (key === "encryption.mode") {
    throw new ApiError(
      400,
      "dedicated_endpoint_required",
      "Change the encryption mode through POST /api/v1/settings/encryption-mode with re-authentication.",
    );
  }
  const definition = settingDefinition(key);
  if (!definition) throw new ApiError(404, "unknown_setting", `Unknown setting "${key}".`);
  await ensureSettingsSeeded(db, ctx.now);
  const body = await readJsonBody(ctx.request);
  const value = validateSettingValue(definition, body["value"]);
  const existing = await queryFirst<SettingRow>(
    db,
    "SELECT key, value_json, group_name, sensitive, updated_at, updated_by_user_id FROM system_settings WHERE key = ?",
    key,
  );
  if (!existing) throw new ApiError(500, "settings_error", "The setting is not seeded.");
  const timestamp = nowIso(ctx.now);
  await db.batch([
    db
      .prepare(
        `UPDATE system_settings SET value_json = ?, updated_at = ?, updated_by_user_id = ? WHERE key = ?`,
      )
      .bind(JSON.stringify(value), timestamp, auth.user.id, key),
    db
      .prepare(
        `INSERT INTO setting_history (id, key, old_value_json, new_value_json, actor_user_id, at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(newId(), key, existing.value_json, JSON.stringify(value), auth.user.id, timestamp),
  ]);
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "settings.change",
      targetType: "setting",
      targetId: key,
      result: "success",
      severity: definition.sensitive ? "warning" : "info",
      detail: { from: parseValue(existing.value_json), to: value },
    },
    ctx.now,
  );
  const updated = await queryFirst<SettingRow>(
    db,
    "SELECT key, value_json, group_name, sensitive, updated_at, updated_by_user_id FROM system_settings WHERE key = ?",
    key,
  );
  return success(updated ? settingJson(updated) : null);
}

export async function updateSettingsBulk(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  await ensureSettingsSeeded(db, ctx.now);
  const body = await readJsonBody(ctx.request);
  const updates = body["settings"];
  if (typeof updates !== "object" || updates === null || Array.isArray(updates)) {
    throw new ApiError(400, "validation_error", "settings must be an object of key/value pairs.");
  }
  const entries = Object.entries(updates as Record<string, unknown>);
  if (entries.length === 0) throw new ApiError(400, "validation_error", "No settings were provided.");
  if (entries.length > 50) throw new ApiError(400, "validation_error", "Update at most 50 settings per request.");
  if (entries.some(([key]) => key === "encryption.mode")) {
    throw new ApiError(
      400,
      "dedicated_endpoint_required",
      "Change the encryption mode through POST /api/v1/settings/encryption-mode.",
    );
  }
  const rows = await queryAll<SettingRow>(db, "SELECT key, value_json, group_name, sensitive, updated_at, updated_by_user_id FROM system_settings");
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const validated: { key: string; value: string | number | boolean; old: SettingRow }[] = [];
  for (const [key, value] of entries) {
    const definition = settingDefinition(key);
    if (!definition) throw new ApiError(400, "unknown_setting", `Unknown setting "${key}".`);
    const old = byKey.get(key);
    if (!old) throw new ApiError(500, "settings_error", `Setting "${key}" is not seeded.`);
    validated.push({ key, value: validateSettingValue(definition, value), old });
  }
  const timestamp = nowIso(ctx.now);
  const statements: D1PreparedStatement[] = [];
  for (const entry of validated) {
    statements.push(
      db
        .prepare("UPDATE system_settings SET value_json = ?, updated_at = ?, updated_by_user_id = ? WHERE key = ?")
        .bind(JSON.stringify(entry.value), timestamp, auth.user.id, entry.key),
    );
    statements.push(
      db
        .prepare(
          `INSERT INTO setting_history (id, key, old_value_json, new_value_json, actor_user_id, at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(newId(), entry.key, entry.old.value_json, JSON.stringify(entry.value), auth.user.id, timestamp),
    );
  }
  await db.batch(statements);
  for (const entry of validated) {
    const definition = settingDefinition(entry.key)!;
    await appendAudit(
      db,
      {
        ...actorFor(auth),
        action: "settings.change",
        targetType: "setting",
        targetId: entry.key,
        result: "success",
        severity: definition.sensitive ? "warning" : "info",
        detail: { from: parseValue(entry.old.value_json), to: entry.value },
      },
      ctx.now,
    );
  }
  return success({ updated: validated.map((entry) => entry.key) });
}

export async function settingHistory(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  const key = ctx.params["key"] ?? "";
  const rows = await queryAll<{
    id: string;
    old_value_json: string | null;
    new_value_json: string;
    actor_user_id: string | null;
    at: string;
  }>(
    db,
    `SELECT id, old_value_json, new_value_json, actor_user_id, at
       FROM setting_history WHERE key = ? ORDER BY at DESC LIMIT 100`,
    key,
  );
  return success({
    items: rows.map((row) => ({
      id: row.id,
      key,
      from: row.old_value_json ? parseValue(row.old_value_json) : null,
      to: parseValue(row.new_value_json),
      actorUserId: row.actor_user_id,
      at: row.at,
    })),
  });
}

export async function changeEncryptionMode(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  await requireReauth(ctx.request, ctx.env, auth, ctx.now);
  await ensureSettingsSeeded(db, ctx.now);
  const body = await readJsonBody(ctx.request);
  const mode = body["mode"];
  if (mode !== "managed" && mode !== "e2ee") {
    throw new ApiError(400, "validation_error", "mode must be managed or e2ee.");
  }
  const reasonRaw = body["reason"];
  if (typeof reasonRaw !== "string" || reasonRaw.trim().length < 10 || reasonRaw.trim().length > 500) {
    throw new ApiError(400, "validation_error", "A reason of 10-500 characters is required.", {
      field: "reason",
    });
  }
  const reason = reasonRaw.trim();
  const current = await queryFirst<SettingRow>(
    db,
    "SELECT key, value_json, group_name, sensitive, updated_at, updated_by_user_id FROM system_settings WHERE key = 'encryption.mode'",
  );
  const fromMode: EncryptionMode = (current ? parseValue(current.value_json) : "managed") === "e2ee" ? "e2ee" : "managed";
  if (fromMode === mode) {
    return success({ mode, changed: false });
  }
  const timestamp = nowIso(ctx.now);
  await db.batch([
    db
      .prepare("UPDATE system_settings SET value_json = ?, updated_at = ?, updated_by_user_id = ? WHERE key = 'encryption.mode'")
      .bind(JSON.stringify(mode), timestamp, auth.user.id),
    db
      .prepare(
        "INSERT INTO setting_history (id, key, old_value_json, new_value_json, actor_user_id, at) VALUES (?, 'encryption.mode', ?, ?, ?, ?)",
      )
      .bind(newId(), JSON.stringify(fromMode), JSON.stringify(mode), auth.user.id, timestamp),
    db
      .prepare(
        "INSERT INTO encryption_mode_history (id, from_mode, to_mode, actor_user_id, reason, at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .bind(newId(), fromMode, mode, auth.user.id, reason, timestamp),
  ]);
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "encryption.change",
      targetType: "setting",
      targetId: "encryption.mode",
      result: "success",
      severity: "critical",
      detail: {
        from: fromMode,
        to: mode,
        reason,
        note: "Applies to new messages and files only; existing content keeps its recorded mode.",
      },
    },
    ctx.now,
  );
  return success({ mode, changed: true, previousMode: fromMode });
}
