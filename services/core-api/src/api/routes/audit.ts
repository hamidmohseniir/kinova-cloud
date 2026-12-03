import { appendAudit, auditHash, parseDetail } from "../audit.js";
import { requireAdmin, requireAuth } from "../auth.js";
import { queryAll, queryFirst } from "../db.js";
import { ApiError, pagination, success } from "../http.js";
import type { RouteContext } from "../router.js";
import { actorFor } from "./auth.js";
import { readSetting } from "../settings-catalog.js";

interface AuditRow {
  seq: number;
  id: string;
  at: string;
  actor_type: string;
  actor_id: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  result: string;
  severity: string;
  detail_json: string;
  ip: string | null;
  prev_hash: string | null;
  hash: string;
}

const AUDIT_COLUMNS =
  "seq, id, at, actor_type, actor_id, action, target_type, target_id, result, severity, detail_json, ip, prev_hash, hash";

function auditJson(row: AuditRow) {
  return {
    seq: Number(row.seq),
    id: row.id,
    at: row.at,
    actorType: row.actor_type,
    actorId: row.actor_id,
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id,
    result: row.result,
    severity: row.severity,
    detail: parseDetail(row.detail_json),
    ip: row.ip,
    prevHash: row.prev_hash,
    hash: row.hash,
  };
}

interface Filter {
  where: string;
  params: (string | number)[];
}

function buildFilter(url: URL): Filter {
  const conditions: string[] = [];
  const params: (string | number)[] = [];
  const actorId = url.searchParams.get("actorId");
  if (actorId) {
    conditions.push("actor_id = ?");
    params.push(actorId);
  }
  const action = url.searchParams.get("action");
  if (action) {
    conditions.push("action = ?");
    params.push(action);
  }
  const result = url.searchParams.get("result");
  if (result) {
    if (!["success", "failure", "denied"].includes(result)) {
      throw new ApiError(400, "validation_error", "result must be success, failure or denied.");
    }
    conditions.push("result = ?");
    params.push(result);
  }
  const severity = url.searchParams.get("severity");
  if (severity) {
    if (!["info", "warning", "critical"].includes(severity)) {
      throw new ApiError(400, "validation_error", "severity must be info, warning or critical.");
    }
    conditions.push("severity = ?");
    params.push(severity);
  }
  const targetType = url.searchParams.get("targetType");
  if (targetType) {
    conditions.push("target_type = ?");
    params.push(targetType);
  }
  const from = url.searchParams.get("from");
  if (from) {
    conditions.push("at >= ?");
    params.push(from);
  }
  const to = url.searchParams.get("to");
  if (to) {
    conditions.push("at <= ?");
    params.push(to);
  }
  return {
    where: conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "",
    params,
  };
}

export async function listAudit(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  const page = pagination(ctx.url, 50, 100);
  const filter = buildFilter(ctx.url);
  const total = await queryFirst<{ total: number }>(
    db,
    `SELECT COUNT(*) AS total FROM audit_logs ${filter.where}`,
    ...filter.params,
  );
  const rows = await queryAll<AuditRow>(
    db,
    `SELECT ${AUDIT_COLUMNS} FROM audit_logs ${filter.where} ORDER BY seq DESC LIMIT ? OFFSET ?`,
    ...filter.params,
    page.pageSize,
    page.offset,
  );
  return success(
    { items: rows.map(auditJson) },
    { page: page.page, pageSize: page.pageSize, total: Number(total?.total ?? 0) },
  );
}

export async function getAudit(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  const row = await queryFirst<AuditRow>(
    db,
    `SELECT ${AUDIT_COLUMNS} FROM audit_logs WHERE id = ?`,
    ctx.params["id"] ?? "",
  );
  if (!row) throw new ApiError(404, "not_found", "The audit entry was not found.");
  return success(auditJson(row));
}

export async function verifyAuditChain(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  const requested = Number(ctx.url.searchParams.get("limit") ?? "2000");
  const limit = Number.isFinite(requested) && requested > 0 ? Math.min(20_000, Math.floor(requested)) : 2000;
  const rows = await queryAll<AuditRow>(
    db,
    `SELECT ${AUDIT_COLUMNS} FROM audit_logs ORDER BY seq DESC LIMIT ?`,
    limit,
  );
  rows.reverse();
  const partial = rows.length === limit;
  let brokenAt: { seq: number; id: string; reason: string } | null = null;
  let previous: AuditRow | null = null;
  for (const row of rows) {
    const expected = await auditHash({
      prevHash: row.prev_hash,
      id: row.id,
      at: row.at,
      actorType: row.actor_type,
      actorId: row.actor_id,
      action: row.action,
      targetType: row.target_type,
      targetId: row.target_id,
      result: row.result,
      severity: row.severity,
      detailJson: row.detail_json,
    });
    if (expected !== row.hash) {
      brokenAt = { seq: Number(row.seq), id: row.id, reason: "hash_mismatch" };
      break;
    }
    if (previous) {
      if (row.prev_hash !== previous.hash) {
        brokenAt = { seq: Number(row.seq), id: row.id, reason: "broken_link" };
        break;
      }
    } else if (!partial && row.prev_hash !== null) {
      brokenAt = { seq: Number(row.seq), id: row.id, reason: "unexpected_first_link" };
      break;
    }
    previous = row;
  }
  const first = rows[0];
  const last = rows[rows.length - 1];
  return success({
    checked: rows.length,
    partial,
    valid: brokenAt === null,
    brokenAt,
    firstSeq: first ? Number(first.seq) : null,
    lastSeq: last ? Number(last.seq) : null,
  });
}

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

export async function exportAuditCsv(ctx: RouteContext): Promise<Response> {
  const db = ctx.env.KINOVA_DB!;
  const auth = await requireAuth(ctx.request, ctx.env, ctx.now);
  requireAdmin(auth);
  const maxRows = Number(await readSetting(db, "audit.exportMaxRows"));
  const cap = Number.isFinite(maxRows) && maxRows > 0 ? Math.min(100_000, Math.floor(maxRows)) : 10_000;
  const requested = Number(ctx.url.searchParams.get("limit") ?? String(cap));
  const limit = Number.isFinite(requested) && requested > 0 ? Math.min(cap, Math.floor(requested)) : cap;
  const filter = buildFilter(ctx.url);
  const rows = await queryAll<AuditRow>(
    db,
    `SELECT ${AUDIT_COLUMNS} FROM audit_logs ${filter.where} ORDER BY seq DESC LIMIT ?`,
    ...filter.params,
    limit,
  );
  const header = [
    "seq",
    "at",
    "actor_type",
    "actor_id",
    "action",
    "target_type",
    "target_id",
    "result",
    "severity",
    "ip",
    "detail_json",
    "prev_hash",
    "hash",
  ];
  const lines = [header.map(csvCell).join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.seq,
        row.at,
        row.actor_type,
        row.actor_id,
        row.action,
        row.target_type,
        row.target_id,
        row.result,
        row.severity,
        row.ip,
        row.detail_json,
        row.prev_hash,
        row.hash,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  await appendAudit(
    db,
    {
      ...actorFor(auth),
      action: "audit.export",
      targetType: "audit",
      targetId: null,
      result: "success",
      severity: "warning",
      detail: { rows: rows.length, limit },
    },
    ctx.now,
  );
  return new Response("\uFEFF" + lines.join("\r\n"), {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="kinova-audit-${ctx.now().toISOString().slice(0, 10)}.csv"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
