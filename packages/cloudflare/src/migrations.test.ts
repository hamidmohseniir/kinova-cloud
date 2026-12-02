import { describe, expect, it } from "vitest";
import { runMigrations, splitSqlStatements, type MigrationExecutor } from "./migrations.js";

describe("splitSqlStatements", () => {
  it("splits statements and strips comments", () => {
    const sql = "-- create table\nCREATE TABLE files (id TEXT);\n/* note; here */\nINSERT INTO files VALUES ('a;b');\n";
    expect(splitSqlStatements(sql)).toEqual([
      "CREATE TABLE files (id TEXT)",
      "INSERT INTO files VALUES ('a;b')",
    ]);
  });

  it("ignores escaped quotes and keeps the tail statement", () => {
    expect(splitSqlStatements("INSERT INTO t VALUES ('it''s; fine')")).toEqual([
      "INSERT INTO t VALUES ('it''s; fine')",
    ]);
    expect(splitSqlStatements("SELECT 1; SELECT 2;")).toEqual(["SELECT 1", "SELECT 2"]);
  });

  it("handles quoted identifiers", () => {
    expect(splitSqlStatements('CREATE INDEX "idx;name" ON files (id);')).toEqual([
      'CREATE INDEX "idx;name" ON files (id)',
    ]);
  });
});

function makeExecutor(applied: string[]) {
  const statements: { sql: string; params?: (string | number | null)[] }[] = [];
  const executor: MigrationExecutor = async (sql, params) => {
    statements.push({ sql, ...(params ? { params } : {}) });
    if (sql.startsWith("SELECT version FROM kinova_migrations")) {
      return [{ results: applied.map((version) => ({ version })) }];
    }
    return [{}];
  };
  return { executor, statements };
}

describe("runMigrations", () => {
  it("applies pending migrations in order and records them", async () => {
    const { executor, statements } = makeExecutor([]);
    const outcome = await runMigrations(
      executor,
      [
        { version: "0001_files", sql: "CREATE TABLE files (id TEXT);" },
        { version: "0002_index", sql: "CREATE INDEX idx ON files (id);" },
      ],
      () => new Date("2026-12-02T00:00:00.000Z"),
    );

    expect(outcome).toEqual({ applied: ["0001_files", "0002_index"], skipped: [] });
    expect(statements[0]?.sql).toContain("CREATE TABLE IF NOT EXISTS kinova_migrations");
    expect(statements.at(-1)).toEqual({
      sql: "INSERT INTO kinova_migrations (version, applied_at) VALUES (?, ?)",
      params: ["0002_index", "2026-12-02T00:00:00.000Z"],
    });
  });

  it("skips migrations already recorded", async () => {
    const { executor, statements } = makeExecutor(["0001_files"]);
    const outcome = await runMigrations(executor, [
      { version: "0001_files", sql: "CREATE TABLE files (id TEXT);" },
      { version: "0002_index", sql: "CREATE INDEX idx ON files (id);" },
    ]);

    expect(outcome).toEqual({ applied: ["0002_index"], skipped: ["0001_files"] });
    expect(statements.some((entry) => entry.sql.includes("CREATE TABLE files"))).toBe(false);
  });

  it("does not record a migration whose statement fails", async () => {
    const executed: string[] = [];
    const executor: MigrationExecutor = async (sql) => {
      executed.push(sql);
      if (sql.startsWith("CREATE TABLE files")) throw new Error("boom");
      return [{}];
    };
    await expect(
      runMigrations(executor, [{ version: "0001_files", sql: "CREATE TABLE files (id TEXT);" }]),
    ).rejects.toThrow("boom");
    expect(executed.some((sql) => sql.startsWith("INSERT INTO kinova_migrations"))).toBe(false);
  });
});
