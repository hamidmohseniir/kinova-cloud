import { execute, queryFirst } from "./db.js";

export interface RateLimitResult {
  allowed: boolean;
  count: number;
  retryAfterSeconds: number;
}

function windowFor(windowSeconds: number, now: () => Date): { start: number; nowSeconds: number } {
  const nowSeconds = Math.floor(now().getTime() / 1000);
  return { start: Math.floor(nowSeconds / windowSeconds) * windowSeconds, nowSeconds };
}

export async function peekRateLimit(
  db: D1Database,
  key: string,
  windowSeconds: number,
  now: () => Date,
): Promise<number> {
  const { start } = windowFor(windowSeconds, now);
  const row = await queryFirst<{ count: number }>(
    db,
    "SELECT count FROM rate_limits WHERE key = ? AND window_start = ?",
    key,
    start,
  );
  return Number(row?.count ?? 0);
}

export async function clearRateLimit(
  db: D1Database,
  key: string,
  now: () => Date,
): Promise<void> {
  const { start } = windowFor(900, now);
  await execute(db, "DELETE FROM rate_limits WHERE key = ? AND window_start <= ?", key, start);
}

export async function incrementRateLimit(
  db: D1Database,
  key: string,
  windowSeconds: number,
  now: () => Date,
): Promise<number> {
  const { start } = windowFor(windowSeconds, now);
  const row = await queryFirst<{ count: number }>(
    db,
    `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT (key, window_start) DO UPDATE SET count = count + 1
     RETURNING count`,
    key,
    start,
  );
  return Number(row?.count ?? 1);
}

export async function hitRateLimit(
  db: D1Database,
  key: string,
  limit: number,
  windowSeconds: number,
  now: () => Date,
): Promise<RateLimitResult> {
  const { start, nowSeconds } = windowFor(windowSeconds, now);
  const row = await queryFirst<{ count: number }>(
    db,
    `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT (key, window_start) DO UPDATE SET count = count + 1
     RETURNING count`,
    key,
    start,
  );
  const count = Number(row?.count ?? 1);
  return {
    allowed: count <= limit,
    count,
    retryAfterSeconds: Math.max(1, start + windowSeconds - nowSeconds),
  };
}

