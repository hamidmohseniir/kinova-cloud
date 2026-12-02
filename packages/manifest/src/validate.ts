import type { Environment, EnvironmentName, Manifest } from "./schema.js";
import { environmentNames, manifestSchema } from "./schema.js";

export type Severity = "error" | "warning";

export interface ValidationIssue {
  severity: Severity;
  code: string;
  path: string;
  message: string;
}

export interface ValidationResult {
  ok: boolean;
  manifest?: Manifest;
  issues: ValidationIssue[];
}

function err(code: string, path: string, message: string): ValidationIssue {
  return { severity: "error", code, path, message };
}

function warn(code: string, path: string, message: string): ValidationIssue {
  return { severity: "warning", code, path, message };
}

function findCycle(graph: Map<string, string[]>): string[] | null {
  const state = new Map<string, "visiting" | "done">();
  const stack: string[] = [];

  const visit = (node: string): string[] | null => {
    const current = state.get(node);
    if (current === "done") return null;
    if (current === "visiting") {
      const start = stack.indexOf(node);
      return [...stack.slice(start), node];
    }
    state.set(node, "visiting");
    stack.push(node);
    for (const dependency of graph.get(node) ?? []) {
      if (!graph.has(dependency)) continue;
      const cycle = visit(dependency);
      if (cycle) return cycle;
    }
    stack.pop();
    state.set(node, "done");
    return null;
  };

  for (const node of graph.keys()) {
    const cycle = visit(node);
    if (cycle) return cycle;
  }
  return null;
}

function validateEnvironment(
  environmentName: EnvironmentName,
  env: Environment,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const base = `environments.${environmentName}`;

  const workerIds = new Set(env.workers.map((w) => w.id));
  const databaseIds = new Set(env.databases.map((d) => d.id));
  const bucketIds = new Set(env.buckets.map((b) => b.id));
  const secretNames = new Set(env.secrets.map((s) => s.name));
  const allIds = new Set<string>();
  const resourceNames = new Map<string, string>();

  const registerId = (id: string, path: string) => {
    if (allIds.has(id)) {
      issues.push(err("duplicate-component-id", path, `Duplicate component id "${id}".`));
    } else {
      allIds.add(id);
    }
  };

  const registerResourceName = (name: string, path: string) => {
    const existing = resourceNames.get(name);
    if (existing) {
      issues.push(
        err(
          "duplicate-resource-name",
          path,
          `Resource name "${name}" is already used by "${existing}".`,
        ),
      );
    } else {
      resourceNames.set(name, path);
    }
  };

  env.workers.forEach((worker, index) => {
    const path = `${base}.workers[${index}]`;
    registerId(worker.id, path);
    registerResourceName(worker.id, path);
  });
  env.databases.forEach((database, index) => {
    const path = `${base}.databases[${index}]`;
    registerId(database.id, path);
    registerResourceName(database.databaseName, path);
  });
  env.buckets.forEach((bucket, index) => {
    const path = `${base}.buckets[${index}]`;
    registerId(bucket.id, path);
    registerResourceName(bucket.bucketName, path);
  });

  const duplicateSecrets = new Set<string>();
  for (const secret of env.secrets) {
    if (duplicateSecrets.has(secret.name)) {
      issues.push(
        err(
          "duplicate-secret-name",
          `${base}.secrets`,
          `Secret "${secret.name}" is declared more than once.`,
        ),
      );
    }
    duplicateSecrets.add(secret.name);
  }

  const disabled = new Set(env.disabled);
  for (const id of disabled) {
    if (!allIds.has(id)) {
      issues.push(
        err("disabled-unknown-component", `${base}.disabled`, `Disabled component "${id}" does not exist.`),
      );
    }
  }

  const graph = new Map<string, string[]>();
  env.workers.forEach((worker, index) => {
    const path = `${base}.workers[${index}]`;
    graph.set(worker.id, worker.dependsOn);
    for (const dependency of worker.dependsOn) {
      if (!allIds.has(dependency)) {
        issues.push(
          err(
            "unknown-dependency",
            path,
            `Worker "${worker.id}" depends on unknown component "${dependency}".`,
          ),
        );
      } else if (disabled.has(dependency)) {
        issues.push(
          err(
            "dependency-disabled",
            path,
            `Worker "${worker.id}" depends on disabled component "${dependency}".`,
          ),
        );
      }
    }
  });

  const cycle = findCycle(graph);
  if (cycle) {
    issues.push(
      err("dependency-cycle", `${base}.workers`, `Dependency cycle detected: ${cycle.join(" -> ")}.`),
    );
  }

  env.workers.forEach((worker, index) => {
    const path = `${base}.workers[${index}]`;
    const bindingNames = new Set<string>();
    for (const binding of worker.bindings) {
      if (bindingNames.has(binding.name)) {
        issues.push(
          err(
            "duplicate-binding-name",
            path,
            `Worker "${worker.id}" declares binding "${binding.name}" more than once.`,
          ),
        );
      }
      bindingNames.add(binding.name);

      if (binding.type === "d1" && !databaseIds.has(binding.database)) {
        issues.push(
          err(
            "unknown-d1-binding",
            path,
            `Binding "${binding.name}" references unknown database "${binding.database}".`,
          ),
        );
      }
      if (binding.type === "r2" && !bucketIds.has(binding.bucket)) {
        issues.push(
          err(
            "unknown-r2-binding",
            path,
            `Binding "${binding.name}" references unknown bucket "${binding.bucket}".`,
          ),
        );
      }
      if (binding.type === "secret" && !secretNames.has(binding.name)) {
        issues.push(
          err(
            "unknown-secret-binding",
            path,
            `Binding "${binding.name}" has no matching entry in "secrets".`,
          ),
        );
      }
      if (binding.type === "d1" && databaseIds.has(binding.database) && disabled.has(binding.database)) {
        issues.push(
          err(
            "binding-disabled",
            path,
            `Binding "${binding.name}" references disabled database "${binding.database}".`,
          ),
        );
      }
      if (binding.type === "r2" && bucketIds.has(binding.bucket) && disabled.has(binding.bucket)) {
        issues.push(
          err(
            "binding-disabled",
            path,
            `Binding "${binding.name}" references disabled bucket "${binding.bucket}".`,
          ),
        );
      }
    }
  });

  env.databases.forEach((database, index) => {
    if (database.schemaVersion !== env.migrations.version) {
      issues.push(
        err(
          "migration-version-mismatch",
          `${base}.databases[${index}]`,
          `Database "${database.id}" schemaVersion ${database.schemaVersion} does not match ` +
            `migrations.version ${env.migrations.version}.`,
        ),
      );
    }
    if (database.migrationsDir !== env.migrations.directory) {
      issues.push(
        warn(
          "migrations-directory-mismatch",
          `${base}.databases[${index}]`,
          `Database "${database.id}" migrationsDir differs from migrations.directory.`,
        ),
      );
    }
  });

  env.buckets.forEach((bucket, index) => {
    if (bucket.access === "public-read") {
      const path = `${base}.buckets[${index}]`;
      const message = `Bucket "${bucket.id}" requests public-read access; Kinova requires private media buckets.`;
      issues.push(
        environmentName === "production"
          ? err("unsafe-bucket-access", path, message)
          : warn("unsafe-bucket-access", path, message),
      );
    }
  });

  env.healthChecks.forEach((check, index) => {
    if (!workerIds.has(check.component)) {
      issues.push(
        err(
          "unknown-health-component",
          `${base}.healthChecks[${index}]`,
          `Health check references unknown worker "${check.component}".`,
        ),
      );
    }
  });

  return issues;
}

export function validateManifest(input: unknown): ValidationResult {
  const parsed = manifestSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map((issue) => ({
        severity: "error" as const,
        code: "schema",
        path: issue.path.join(".") || "(root)",
        message: issue.message,
      })),
    };
  }

  const issues: ValidationIssue[] = [];
  for (const name of environmentNames) {
    issues.push(...validateEnvironment(name, parsed.data.environments[name]));
  }

  return {
    ok: !issues.some((issue) => issue.severity === "error"),
    manifest: parsed.data,
    issues,
  };
}
