import { DatabaseSync } from "node:sqlite";

interface StatementRecord {
  sql: string;
  params: unknown[];
}

export interface SqliteD1 {
  db: D1Database;
  raw: DatabaseSync;
  close(): void;
}

/**
 * Test-only D1 adapter backed by Node's built-in SQLite. It implements the
 * subset of the D1 API used by the core API and executes `batch()` inside a
 * real transaction, matching D1's atomic batch semantics.
 */
export function createSqliteD1(): SqliteD1 {
  const raw = new DatabaseSync(":memory:");
  raw.exec("PRAGMA foreign_keys = ON");
  const records = new WeakMap<object, StatementRecord>();

  function prepare(sql: string): D1PreparedStatement {
    const record: StatementRecord = { sql, params: [] };
    const statement: Record<string, unknown> = {};
    records.set(statement, record);

    statement.bind = (...values: unknown[]) => {
      record.params = values;
      return statement;
    };
    statement.first = async <T>(column?: string): Promise<T | null> => {
      const row = raw.prepare(sql).get(...(record.params as never[])) as
        | Record<string, unknown>
        | undefined;
      if (!row) return null;
      return (column ? row[column] : row) as T;
    };
    statement.all = async <T>(): Promise<D1Result<T>> => {
      const results = raw.prepare(sql).all(...(record.params as never[])) as T[];
      return { results, success: true, meta: {} } as D1Result<T>;
    };
    statement.run = async (): Promise<D1Result> => {
      const info = raw.prepare(sql).run(...(record.params as never[]));
      return {
        success: true,
        results: [],
        meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) },
      } as unknown as D1Result;
    };
    return statement as unknown as D1PreparedStatement;
  }

  const db = {
    prepare,
    exec: async () => ({ count: 0, duration: 0 }),
    batch: async (statements: D1PreparedStatement[]): Promise<D1Result[]> => {
      raw.exec("BEGIN");
      try {
        const results = statements.map((entry) => {
          const record = records.get(entry as object);
          if (!record) throw new Error("Unknown prepared statement in batch.");
          const info = raw.prepare(record.sql).run(...(record.params as never[]));
          return {
            success: true,
            results: [],
            meta: { changes: Number(info.changes) },
          } as unknown as D1Result;
        });
        raw.exec("COMMIT");
        return results;
      } catch (error) {
        raw.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as D1Database;

  return { db, raw, close: () => raw.close() };
}

export function splitSqlStatements(source: string): string[] {
  return source
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n")
    .split(";")
    .map((statement) => statement.trim())
    .filter(Boolean);
}
