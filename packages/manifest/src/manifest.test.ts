import { describe, expect, it } from "vitest";
import {
  emptyObservedState,
  planDeployment,
  validateManifest,
  type Manifest,
} from "./index.js";

function environment(overrides: Record<string, unknown> = {}) {
  return {
    description: "",
    disabled: [],
    workers: [
      {
        id: "core-api",
        kind: "worker",
        version: "0.1.0",
        entry: "services/core-api/src/index.ts",
        compatibilityDate: "2026-12-01",
        dependsOn: [],
        bindings: [
          { type: "d1", name: "KINOVA_DB", database: "core-db" },
          { type: "r2", name: "KINOVA_MEDIA", bucket: "media" },
          { type: "secret", name: "invite-token-secret" },
        ],
        healthPath: "/health",
        readyPath: "/ready",
      },
    ],
    databases: [
      {
        id: "core-db",
        kind: "database",
        version: "0.1.0",
        databaseName: "kinova-core-dev",
        migrationsDir: "services/core-api/migrations",
        schemaVersion: 0,
      },
    ],
    buckets: [
      {
        id: "media",
        kind: "bucket",
        version: "0.1.0",
        bucketName: "kinova-media-dev",
        access: "private",
      },
    ],
    secrets: [{ name: "invite-token-secret", description: "Invitation token signing key." }],
    migrations: { directory: "services/core-api/migrations", version: 0 },
    healthChecks: [{ component: "core-api", path: "/health", expectStatus: 200 }],
    ...overrides,
  };
}

function manifest(overrides: Record<string, unknown> = {}): Manifest {
  return {
    schemaVersion: 1,
    product: { name: "kinova", version: "0.1.0" },
    compatibleInstaller: { min: "0.1.0" },
    environments: {
      development: environment(),
      staging: environment({ description: "staging" }),
      production: environment({ description: "production" }),
    },
    ...overrides,
  } as Manifest;
}

function errorCodes(input: unknown): string[] {
  return validateManifest(input).issues
    .filter((issue) => issue.severity === "error")
    .map((issue) => issue.code);
}

describe("validateManifest", () => {
  it("accepts a valid manifest and applies defaults", () => {
    const result = validateManifest(manifest());
    expect(result.ok).toBe(true);
    expect(result.issues.filter((issue) => issue.severity === "error")).toHaveLength(0);
    expect(result.manifest?.environments.development.workers[0]?.healthPath).toBe("/health");
  });

  it("rejects secret values inside the manifest", () => {
    const input = manifest();
    (input.environments.development.secrets as unknown[]) = [
      { name: "invite-token-secret", value: "super-secret" },
    ];
    expect(validateManifest(input).ok).toBe(false);
  });

  it("detects duplicate component identifiers and resource names", () => {
    const input = manifest();
    (input.environments.development.databases as unknown[]).push({
      id: "core-api",
      kind: "database",
      version: "0.1.0",
      databaseName: "kinova-core-dev",
      migrationsDir: "services/core-api/migrations",
      schemaVersion: 0,
    });
    const codes = errorCodes(input);
    expect(codes).toContain("duplicate-component-id");
    expect(codes).toContain("duplicate-resource-name");
  });

  it("detects unknown dependencies and cycles", () => {
    const input = manifest();
    const workers = input.environments.development.workers;
    workers[0]!.dependsOn = ["ghost"];
    expect(errorCodes(input)).toContain("unknown-dependency");

    const cyclic = manifest();
    cyclic.environments.development.workers[0]!.dependsOn = ["worker-b"];
    cyclic.environments.development.workers.push({
      id: "worker-b",
      kind: "worker",
      version: "0.1.0",
      entry: "services/core-api/src/index.ts",
      compatibilityDate: "2026-12-01",
      dependsOn: ["core-api"],
      bindings: [],
      healthPath: "/health",
      readyPath: "/ready",
    });
    expect(errorCodes(cyclic)).toContain("dependency-cycle");
  });

  it("detects invalid bindings", () => {
    const input = manifest();
    input.environments.development.workers[0]!.bindings[0] = {
      type: "d1",
      name: "KINOVA_DB",
      database: "missing-db",
    };
    expect(errorCodes(input)).toContain("unknown-d1-binding");
  });

  it("detects migration version mismatches", () => {
    const input = manifest();
    input.environments.development.databases[0]!.schemaVersion = 2;
    expect(errorCodes(input)).toContain("migration-version-mismatch");
  });

  it("treats public buckets as errors in production and warnings elsewhere", () => {
    const input = manifest();
    input.environments.production.buckets[0]!.access = "public-read";
    const production = validateManifest(input);
    expect(production.ok).toBe(false);
    expect(production.issues.some((i) => i.code === "unsafe-bucket-access" && i.severity === "error")).toBe(true);

    const dev = manifest();
    dev.environments.development.buckets[0]!.access = "public-read";
    const development = validateManifest(dev);
    expect(development.issues.some((i) => i.code === "unsafe-bucket-access" && i.severity === "warning")).toBe(true);
  });
});

describe("planDeployment", () => {
  it("creates missing resources in a deterministic order", () => {
    const input = validateManifest(manifest()).manifest!;
    const options = { storageProvider: "r2" } as const;
    const first = planDeployment(input, "development", emptyObservedState(), options);
    const second = planDeployment(input, "development", emptyObservedState(), options);

    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(first.actions.map((a) => a.action)).toEqual(["create", "create", "create"]);
    expect(first.actions.map((a) => a.type)).toEqual(["database", "bucket", "worker"]);
    expect(first.summary.create).toBe(3);
    expect(first.blocked).toBe(false);
  });

  it("reuses existing resources and updates existing workers", () => {
    const input = validateManifest(manifest()).manifest!;
    const plan = planDeployment(
      input,
      "development",
      {
        databases: [{ name: "kinova-core-dev", uuid: "abc" }],
        buckets: [{ name: "kinova-media-dev" }],
        workers: [{ name: "core-api", version: "0.1.0" }],
        source: "cloudflare",
      },
      { storageProvider: "r2" },
    );
    expect(plan.actions.map((a) => a.action)).toEqual(["reuse", "reuse", "update"]);
    expect(plan.observedSource).toBe("cloudflare");
  });

  it("marks media as provided by Google Drive instead of provisioning R2", () => {
    const input = validateManifest(manifest()).manifest!;
    const plan = planDeployment(input, "development", emptyObservedState());
    const media = plan.actions.find((a) => a.id === "media");
    expect(media?.action).toBe("provided");
    expect(media?.implemented).toBe(true);
    expect(plan.summary.provided).toBe(1);
    expect(plan.summary.create).toBe(2);
    expect(plan.blocked).toBe(false);
  });

  it("skips disabled components", () => {
    const input = manifest();
    input.environments.development.disabled = ["media"];
    const parsed = validateManifest(input).manifest!;
    const plan = planDeployment(parsed, "development", emptyObservedState());
    const media = plan.actions.find((a) => a.id === "media");
    expect(media?.action).toBe("skip");
  });

  it("blocks public bucket creation", () => {
    const input = manifest();
    input.environments.development.buckets[0]!.access = "public-read";
    const parsed = validateManifest(input).manifest!;
    const plan = planDeployment(parsed, "development", emptyObservedState());
    expect(plan.blocked).toBe(true);
    expect(plan.actions.find((a) => a.type === "bucket")?.action).toBe("blocked");
  });

  it("flags downgrades as destructive and requiring confirmation", () => {
    const input = validateManifest(manifest()).manifest!;
    const plan = planDeployment(input, "development", {
      databases: [],
      buckets: [],
      workers: [{ name: "core-api", version: "0.2.0" }],
      source: "local-state",
    });
    const worker = plan.actions.find((a) => a.type === "worker");
    expect(worker?.destructive).toBe(true);
    expect(plan.requiresConfirmation).toBe(true);
    expect(plan.summary.destructive).toBe(1);
  });
});
