import { requireAdmin, requireAuth } from "../auth.js";
import { queryAll, queryFirst } from "../db.js";
import { nowIso, pagination, success } from "../http.js";
import type { RouteContext } from "../router.js";
import {
  ensureProviderCatalog,
  providerFor,
  providerJson,
  type ProviderRow,
} from "../storage-providers.js";
import { readSetting } from "../settings-catalog.js";
import { summarizeQuota } from "../../storage/index.js";

async function scalar(db: D1Database, sql: string, ...params: (string | number)[]): Promise<number> {
  const row = await queryFirst<{ value: number }>(db, sql, ...params);
  return Number(row?.value ?? 0);
}

interface Alert {
  code: string;
  level: "warning" | "critical" | "info";
  message: string;
}

export async function monitoringSummary(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  await ensureProviderCatalog(db, ctx.env);
  const now = ctx.now();
  const nowIsoString = now.toISOString();
  const dayAgo = new Date(now.getTime() - 24 * 3_600_000).toISOString();
  const hourAgo = new Date(now.getTime() - 3_600_000).toISOString();
  const minuteAgo = new Date(now.getTime() - 15 * 60_000).toISOString();

  const [
    membersActive,
    membersInvited,
    membersSuspended,
    devicesActive,
    devicesRevoked,
    sessionsActive,
    conversationsActive,
    messagesTotal,
    messagesManaged,
    messagesE2ee,
    messagesDay,
    attachmentsStored,
    attachmentsDay,
    auditDay,
    failedLoginsDay,
    apiErrorsDay,
    apiErrorsHour,
    failedLogins15m,
  ] = await Promise.all([
    scalar(db, "SELECT COUNT(*) AS value FROM family_members WHERE status = 'active'"),
    scalar(db, "SELECT COUNT(*) AS value FROM family_members WHERE status = 'invited'"),
    scalar(db, "SELECT COUNT(*) AS value FROM family_members WHERE status = 'suspended'"),
    scalar(db, "SELECT COUNT(*) AS value FROM devices WHERE status = 'active'"),
    scalar(db, "SELECT COUNT(*) AS value FROM devices WHERE status = 'revoked'"),
    scalar(
      db,
      "SELECT COUNT(*) AS value FROM sessions WHERE revoked_at IS NULL AND access_expires_at > ?",
      nowIsoString,
    ),
    scalar(db, "SELECT COUNT(*) AS value FROM conversations WHERE status = 'active'"),
    scalar(db, "SELECT COUNT(*) AS value FROM messages WHERE deleted_at IS NULL"),
    scalar(db, "SELECT COUNT(*) AS value FROM messages WHERE deleted_at IS NULL AND encryption_mode = 'managed'"),
    scalar(db, "SELECT COUNT(*) AS value FROM messages WHERE deleted_at IS NULL AND encryption_mode = 'e2ee'"),
    scalar(db, "SELECT COUNT(*) AS value FROM messages WHERE deleted_at IS NULL AND created_at >= ?", dayAgo),
    scalar(db, "SELECT COUNT(*) AS value FROM attachments WHERE status IN ('stored', 'archived')"),
    scalar(db, "SELECT COUNT(*) AS value FROM attachments WHERE created_at >= ?", dayAgo),
    scalar(db, "SELECT COUNT(*) AS value FROM audit_logs WHERE at >= ?", dayAgo),
    scalar(db, "SELECT COUNT(*) AS value FROM login_history WHERE result = 'failed' AND at >= ?", dayAgo),
    scalar(db, "SELECT COUNT(*) AS value FROM api_errors WHERE at >= ?", dayAgo),
    scalar(db, "SELECT COUNT(*) AS value FROM api_errors WHERE at >= ?", hourAgo),
    scalar(db, "SELECT COUNT(*) AS value FROM login_history WHERE result = 'failed' AND at >= ?", minuteAgo),
  ]);

  const storageBytes = await queryFirst<{ total: number | null }>(
    db,
    "SELECT SUM(size_bytes) AS total FROM attachments WHERE status IN ('stored', 'archived')",
  );

  const providerRows = await queryAll<ProviderRow>(
    db,
    `SELECT id, kind, name, status, is_default, path, error, last_check_at, created_at, updated_at
       FROM storage_providers ORDER BY is_default DESC, name ASC`,
  );
  const providers = providerRows.map(providerJson);
  const defaultRow = providerRows.find((row) => row.is_default === 1) ?? null;
  let storageProbe: Record<string, unknown>;
  if (!defaultRow) {
    storageProbe = { status: "not_configured" };
  } else {
    const provider = providerFor(defaultRow, ctx.env);
    if (!provider) {
      storageProbe = { status: "credentials_missing", providerId: defaultRow.id };
    } else {
      try {
        const snapshot = await provider.snapshot();
        const warn = Number(await readSetting(db, "quota.warnPercent"));
        const summary = summarizeQuota(snapshot.quota, {
          warnPercent: Number.isFinite(warn) ? warn : 85,
          criticalPercent: 95,
        });
        storageProbe = {
          status: "ok",
          providerId: defaultRow.id,
          limitBytes: summary.limitBytes,
          usageBytes: summary.usageBytes,
          remainingBytes: summary.remainingBytes,
          usedPercent: summary.usedPercent,
          warningLevel: summary.warningLevel,
          checkedAt: nowIsoString,
        };
      } catch {
        storageProbe = { status: "unavailable", providerId: defaultRow.id, checkedAt: nowIsoString };
      }
    }
  }

  const lastBackup = await queryFirst<{
    id: string;
    status: string;
    started_at: string;
    finished_at: string | null;
    error: string | null;
  }>(
    db,
    "SELECT id, status, started_at, finished_at, error FROM backup_jobs ORDER BY started_at DESC LIMIT 1",
  );

  const recentEvents = await queryAll<{
    id: string;
    type: string;
    severity: string;
    detail_json: string;
    created_at: string;
  }>(db, "SELECT id, type, severity, detail_json, created_at FROM system_events ORDER BY created_at DESC LIMIT 10");

  return success({
    generatedAt: nowIsoString,
    database: { status: "ok" },
    members: {
      active: membersActive,
      invited: membersInvited,
      suspended: membersSuspended,
    },
    devices: { active: devicesActive, revoked: devicesRevoked },
    sessions: { active: sessionsActive },
    conversations: { active: conversationsActive },
    messages: {
      total: messagesTotal,
      managed: messagesManaged,
      e2ee: messagesE2ee,
      last24h: messagesDay,
    },
    attachments: {
      stored: attachmentsStored,
      last24h: attachmentsDay,
      storedBytes: Number(storageBytes?.total ?? 0),
    },
    audit: { last24h: auditDay },
    auth: { failedLoginsLast24h: failedLoginsDay },
    errors: { last24h: apiErrorsDay, lastHour: apiErrorsHour },
    storage: storageProbe,
    providers,
    lastBackup: lastBackup
      ? {
          id: lastBackup.id,
          status: lastBackup.status,
          startedAt: lastBackup.started_at,
          finishedAt: lastBackup.finished_at,
          error: lastBackup.error,
        }
      : null,
    recentEvents: recentEvents.map((event) => ({
      id: event.id,
      type: event.type,
      severity: event.severity,
      detail: safeParse(event.detail_json),
      createdAt: event.created_at,
    })),
    failedLogins15m,
  });
}

function safeParse(json: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(json) as unknown;
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export async function monitoringAlerts(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  await ensureProviderCatalog(db, ctx.env);
  const now = ctx.now();
  const hourAgo = new Date(now.getTime() - 3_600_000).toISOString();
  const minuteAgo = new Date(now.getTime() - 15 * 60_000).toISOString();
  const alerts: Alert[] = [];

  const providerErrors = await queryAll<ProviderRow>(
    db,
    `SELECT id, kind, name, status, is_default, path, error, last_check_at, created_at, updated_at
       FROM storage_providers WHERE status = 'error'`,
  );
  for (const provider of providerErrors) {
    alerts.push({
      code: "provider_error",
      level: "critical",
      message: `${provider.name} reported an error (${provider.error ?? "unknown"}).`,
    });
  }
  const connected = await scalar(db, "SELECT COUNT(*) AS value FROM storage_providers WHERE status = 'connected'");
  if (connected === 0) {
    alerts.push({
      code: "no_connected_provider",
      level: "critical",
      message: "No storage provider is connected; uploads and backups will fail.",
    });
  }
  const errorCount = await scalar(db, "SELECT COUNT(*) AS value FROM api_errors WHERE at >= ?", hourAgo);
  if (errorCount >= 20) {
    alerts.push({
      code: "api_error_spike",
      level: "warning",
      message: `${errorCount} API errors were recorded in the last hour.`,
    });
  }
  const limit = Number(await readSetting(db, "security.failedLoginLimit"));
  const failed = await scalar(
    db,
    "SELECT COUNT(*) AS value FROM login_history WHERE result = 'failed' AND at >= ?",
    minuteAgo,
  );
  if (Number.isFinite(limit) && failed >= limit) {
    alerts.push({
      code: "failed_login_spike",
      level: "warning",
      message: `${failed} failed sign-in attempts were recorded in the last 15 minutes.`,
    });
  }
  const failedBackup = await queryFirst<{ id: string; error: string | null; started_at: string }>(
    db,
    "SELECT id, error, started_at FROM backup_jobs ORDER BY started_at DESC LIMIT 1",
  );
  if (failedBackup && failedBackup.error) {
    alerts.push({
      code: "backup_failed",
      level: "warning",
      message: `The latest backup (${failedBackup.id}) failed: ${failedBackup.error}.`,
    });
  }
  const defaultRow = await queryFirst<ProviderRow>(
    db,
    `SELECT id, kind, name, status, is_default, path, error, last_check_at, created_at, updated_at
       FROM storage_providers WHERE is_default = 1 AND status = 'connected' LIMIT 1`,
  );
  if (defaultRow) {
    const provider = providerFor(defaultRow, ctx.env);
    if (provider) {
      try {
        const snapshot = await provider.snapshot();
        const warnPercent = Number(await readSetting(db, "quota.warnPercent"));
        const summary = summarizeQuota(snapshot.quota, {
          warnPercent: Number.isFinite(warnPercent) ? warnPercent : 85,
          criticalPercent: 95,
        });
        if (summary.warningLevel === "warning") {
          alerts.push({
            code: "storage_quota_warning",
            level: "warning",
            message: `${defaultRow.name} is at ${summary.usedPercent ?? "?"}% of its quota.`,
          });
        } else if (summary.warningLevel === "critical" || summary.warningLevel === "full") {
          alerts.push({
            code: "storage_quota_critical",
            level: "critical",
            message: `${defaultRow.name} storage is nearly or fully exhausted.`,
          });
        }
      } catch {
        // The provider was reachable at last check; a transient probe failure is not an alert here.
      }
    }
  }

  return success({ generatedAt: now.toISOString(), alerts });
}

export async function listSystemEvents(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  const page = pagination(ctx.url, 50, 200);
  const total = await queryFirst<{ total: number }>(db, "SELECT COUNT(*) AS total FROM system_events");
  const rows = await queryAll<{
    id: string;
    type: string;
    severity: string;
    detail_json: string;
    created_at: string;
  }>(
    db,
    "SELECT id, type, severity, detail_json, created_at FROM system_events ORDER BY created_at DESC LIMIT ? OFFSET ?",
    page.pageSize,
    page.offset,
  );
  return success(
    {
      items: rows.map((row) => ({
        id: row.id,
        type: row.type,
        severity: row.severity,
        detail: safeParse(row.detail_json),
        createdAt: row.created_at,
      })),
    },
    { page: page.page, pageSize: page.pageSize, total: Number(total?.total ?? 0) },
  );
}

export async function listApiErrors(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  const page = pagination(ctx.url, 50, 200);
  const total = await queryFirst<{ total: number }>(db, "SELECT COUNT(*) AS total FROM api_errors");
  const rows = await queryAll<{
    id: string;
    at: string;
    method: string;
    path: string;
    status: number;
    code: string;
    detail: string | null;
  }>(
    db,
    "SELECT id, at, method, path, status, code, detail FROM api_errors ORDER BY at DESC LIMIT ? OFFSET ?",
    page.pageSize,
    page.offset,
  );
  return success(
    {
      items: rows.map((row) => ({
        id: row.id,
        at: row.at,
        method: row.method,
        path: row.path,
        status: Number(row.status),
        code: row.code,
        detail: row.detail,
      })),
    },
    { page: page.page, pageSize: page.pageSize, total: Number(total?.total ?? 0) },
  );
}

export async function listAdminAccessLogs(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  const page = pagination(ctx.url, 50, 200);
  const total = await queryFirst<{ total: number }>(db, "SELECT COUNT(*) AS total FROM admin_access_logs");
  const rows = await queryAll<{
    id: string;
    admin_account_id: string;
    conversation_id: string;
    message_id: string | null;
    action: string;
    reason: string;
    device_id: string | null;
    key_version_id: string | null;
    at: string;
    ip: string | null;
  }>(
    db,
    `SELECT id, admin_account_id, conversation_id, message_id, action, reason, device_id, key_version_id, at, ip
       FROM admin_access_logs ORDER BY at DESC LIMIT ? OFFSET ?`,
    page.pageSize,
    page.offset,
  );
  return success(
    {
      items: rows.map((row) => ({
        id: row.id,
        adminAccountId: row.admin_account_id,
        conversationId: row.conversation_id,
        messageId: row.message_id,
        action: row.action,
        reason: row.reason,
        deviceId: row.device_id,
        keyVersionId: row.key_version_id,
        at: row.at,
        ip: row.ip,
      })),
    },
    { page: page.page, pageSize: page.pageSize, total: Number(total?.total ?? 0) },
  );
}
