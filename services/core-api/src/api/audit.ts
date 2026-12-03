import { newId, queryFirst, execute } from "./db.js";
import { sha256Hex } from "./http.js";

export type AuditActorType = "admin" | "member" | "device" | "system" | "anonymous";
export type AuditResult = "success" | "failure" | "denied";
export type AuditSeverity = "info" | "warning" | "critical";

export interface AuditInput {
  actorType: AuditActorType;
  actorId?: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  result: AuditResult;
  severity?: AuditSeverity;
  detail?: Record<string, unknown>;
  ip?: string | null;
}

export interface AuditRecord {
  seq: number;
  id: string;
  at: string;
  actor_type: AuditActorType;
  actor_id: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  result: AuditResult;
  severity: AuditSeverity;
  detail_json: string;
  ip: string | null;
  prev_hash: string | null;
  hash: string;
}

export function auditHash(record: {
  prevHash: string | null;
  id: string;
  at: string;
  action: string;
  actorType: string;
  actorId: string | null;
  targetType: string | null;
  targetId: string | null;
  result: string;
  severity: string;
  detailJson: string;
}): Promise<string> {
  return sha256Hex(
    [
      record.prevHash ?? "",
      record.id,
      record.at,
      record.actorType,
      record.actorId ?? "",
      record.action,
      record.targetType ?? "",
      record.targetId ?? "",
      record.result,
      record.severity,
      record.detailJson,
    ].join("|"),
  );
}

/**
 * Appends an audit entry with a SHA-256 hash chain. D1 serializes writes, but
 * two concurrent appends could read the same previous hash; the chain is
 * tamper-evident against in-place edits, not a distributed ledger.
 */
export async function appendAudit(
  db: D1Database,
  input: AuditInput,
  now: () => Date,
): Promise<void> {
  const previous = await queryFirst<{ hash: string }>(
    db,
    "SELECT hash FROM audit_logs ORDER BY seq DESC LIMIT 1",
  );
  const id = newId();
  const at = now().toISOString();
  const detailJson = JSON.stringify(input.detail ?? {});
  const prevHash = previous?.hash ?? null;
  const hash = await auditHash({
    prevHash,
    id,
    at,
    actorType: input.actorType,
    actorId: input.actorId ?? null,
    action: input.action,
    targetType: input.targetType ?? null,
    targetId: input.targetId ?? null,
    result: input.result,
    severity: input.severity ?? "info",
    detailJson,
  });
  await execute(
    db,
    `INSERT INTO audit_logs
       (id, at, actor_type, actor_id, action, target_type, target_id, result, severity, detail_json, ip, prev_hash, hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    at,
    input.actorType,
    input.actorId ?? null,
    input.action,
    input.targetType ?? null,
    input.targetId ?? null,
    input.result,
    input.severity ?? "info",
    detailJson,
    input.ip ?? null,
    prevHash,
    hash,
  );
}

export async function recordSystemEvent(
  db: D1Database,
  input: { type: string; severity: AuditSeverity; detail?: Record<string, unknown> },
  now: () => Date,
): Promise<void> {
  await execute(
    db,
    "INSERT INTO system_events (id, type, severity, detail_json, created_at) VALUES (?, ?, ?, ?, ?)",
    newId(),
    input.type,
    input.severity,
    JSON.stringify(input.detail ?? {}),
    now().toISOString(),
  );
}

export async function recordApiError(
  db: D1Database,
  input: { method: string; path: string; status: number; code: string; detail?: string },
  now: () => Date,
): Promise<void> {
  try {
    await execute(
      db,
      `INSERT INTO api_errors (id, at, method, path, status, code, detail)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      newId(),
      now().toISOString(),
      input.method,
      input.path,
      input.status,
      input.code,
      input.detail ?? null,
    );
  } catch {
    // Error telemetry must never mask the original response.
  }
}

export function parseDetail(json: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(json) as unknown;
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // fall through
  }
  return {};
}
