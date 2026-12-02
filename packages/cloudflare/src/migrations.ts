export interface Migration {
  version: string;
  sql: string;
}

export interface MigrationExecutor {
  (
    sql: string,
    params?: (string | number | null)[],
  ): Promise<{ results?: Record<string, unknown>[] }[]>;
}

export interface MigrationOutcome {
  applied: string[];
  skipped: string[];
}

const TRACKING_TABLE_SQL =
  "CREATE TABLE IF NOT EXISTS kinova_migrations (" +
  "version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)";

/**
 * Splits a migration file into statements. Semicolons inside quoted strings and
 * comments do not terminate a statement. Trigger bodies containing `;` inside
 * BEGIN ... END are not supported; keep migrations to plain DDL/DML.
 */
export function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = "";
  let quote: "'" | '"' | "`" | "]" | null = null;

  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index]!;
    const next = sql[index + 1];

    if (quote) {
      current += char;
      if (quote === "]") {
        if (char === "]") quote = null;
        continue;
      }
      if (char === quote) {
        if (next === quote) {
          current += next;
          index += 1;
        } else {
          quote = null;
        }
      }
      continue;
    }

    if (char === "-" && next === "-") {
      while (index < sql.length && sql[index] !== "\n") index += 1;
      current += "\n";
      continue;
    }
    if (char === "/" && next === "*") {
      index += 2;
      while (index < sql.length && !(sql[index] === "*" && sql[index + 1] === "/")) index += 1;
      index += 1;
      continue;
    }
    if (char === "'" || char === '"' || char === "`") {
      quote = char;
      current += char;
      continue;
    }
    if (char === "[") {
      quote = "]";
      current += char;
      continue;
    }
    if (char === ";") {
      const statement = current.trim();
      if (statement) statements.push(statement);
      current = "";
      continue;
    }
    current += char;
  }

  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

export async function runMigrations(
  executor: MigrationExecutor,
  migrations: Migration[],
  now: () => Date = () => new Date(),
): Promise<MigrationOutcome> {
  await executor(TRACKING_TABLE_SQL);
  const [tracked] = await executor("SELECT version FROM kinova_migrations");
  const appliedVersions = new Set(
    (tracked?.results ?? [])
      .map((row) => row.version)
      .filter((version): version is string => typeof version === "string"),
  );

  const applied: string[] = [];
  const skipped: string[] = [];
  for (const migration of migrations) {
    if (appliedVersions.has(migration.version)) {
      skipped.push(migration.version);
      continue;
    }
    for (const statement of splitSqlStatements(migration.sql)) {
      await executor(statement);
    }
    await executor(
      "INSERT INTO kinova_migrations (version, applied_at) VALUES (?, ?)",
      [migration.version, now().toISOString()],
    );
    applied.push(migration.version);
  }

  return { applied, skipped };
}
