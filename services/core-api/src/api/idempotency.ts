import { execute, queryFirst } from "./db.js";
import { ApiError, sha256Hex } from "./http.js";

export interface StoredIdempotentResponse {
  status: number;
  body: unknown;
}

export function idempotencyKey(request: Request): string | null {
  const value = request.headers.get("idempotency-key");
  if (!value) return null;
  const key = value.trim();
  if (key.length < 8 || key.length > 128 || !/^[A-Za-z0-9._:-]+$/.test(key)) {
    throw new ApiError(
      400,
      "invalid_idempotency_key",
      "Idempotency-Key must be 8-128 characters of A-Z, a-z, 0-9, dot, underscore, colon or dash.",
    );
  }
  return key;
}

export async function requestFingerprint(request: Request, body: unknown): Promise<string> {
  return sha256Hex(`${request.method} ${new URL(request.url).pathname} ${JSON.stringify(body)}`);
}

export async function findIdempotentResponse(
  db: D1Database,
  userId: string,
  key: string,
  fingerprint: string,
  now: () => Date,
): Promise<StoredIdempotentResponse | null> {
  const row = await queryFirst<{
    request_hash: string;
    status_code: number;
    response_json: string;
    expires_at: string;
  }>(
    db,
    "SELECT request_hash, status_code, response_json, expires_at FROM idempotency_keys WHERE user_id = ? AND key = ?",
    userId,
    key,
  );
  if (!row) return null;
  if (row.expires_at <= now().toISOString()) return null;
  if (row.request_hash !== fingerprint) {
    throw new ApiError(
      409,
      "idempotency_conflict",
      "This Idempotency-Key was already used with a different request.",
    );
  }
  let body: unknown;
  try {
    body = JSON.parse(row.response_json);
  } catch {
    body = null;
  }
  return { status: row.status_code, body };
}

export async function storeIdempotentResponse(
  db: D1Database,
  input: {
    userId: string;
    key: string;
    fingerprint: string;
    status: number;
    body: unknown;
    ttlSeconds: number;
  },
  now: () => Date,
): Promise<void> {
  const timestamp = now();
  await execute(
    db,
    `INSERT INTO idempotency_keys (user_id, key, request_hash, status_code, response_json, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id, key) DO UPDATE SET
       request_hash = excluded.request_hash,
       status_code = excluded.status_code,
       response_json = excluded.response_json,
       created_at = excluded.created_at,
       expires_at = excluded.expires_at`,
    input.userId,
    input.key,
    input.fingerprint,
    input.status,
    JSON.stringify(input.body),
    timestamp.toISOString(),
    new Date(timestamp.getTime() + input.ttlSeconds * 1000).toISOString(),
  );
}
