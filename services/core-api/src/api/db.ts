import { ApiError } from "./http.js";

type Param = string | number | null;

function wrapError(error: unknown): never {
  if (error instanceof ApiError) throw error;
  throw new ApiError(503, "database_unavailable", "The database is temporarily unavailable.");
}

export async function queryFirst<T>(
  db: D1Database,
  sql: string,
  ...params: Param[]
): Promise<T | null> {
  try {
    const row = await db.prepare(sql).bind(...params).first<T>();
    return row ?? null;
  } catch (error) {
    wrapError(error);
  }
}

export async function queryAll<T>(
  db: D1Database,
  sql: string,
  ...params: Param[]
): Promise<T[]> {
  try {
    const result = await db.prepare(sql).bind(...params).all<T>();
    return result.results ?? [];
  } catch (error) {
    wrapError(error);
  }
}

export async function execute(
  db: D1Database,
  sql: string,
  ...params: Param[]
): Promise<void> {
  try {
    await db.prepare(sql).bind(...params).run();
  } catch (error) {
    wrapError(error);
  }
}

export function statement(db: D1Database, sql: string, ...params: Param[]): D1PreparedStatement {
  return db.prepare(sql).bind(...params);
}

/** D1 batch executes statements atomically as a transaction. */
export async function batch(db: D1Database, statements: D1PreparedStatement[]): Promise<void> {
  if (statements.length === 0) return;
  try {
    await db.batch(statements);
  } catch (error) {
    wrapError(error);
  }
}

export function newId(): string {
  return crypto.randomUUID();
}
