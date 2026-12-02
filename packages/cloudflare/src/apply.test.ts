import { describe, expect, it, vi } from "vitest";
import type { DeploymentPlan, PlanAction } from "@kinova/manifest";
import { applyPlan, type Provisioner } from "./apply.js";

function planAction(overrides: Partial<PlanAction>): PlanAction {
  return {
    id: "core-db",
    type: "database",
    resourceName: "kinova-core",
    action: "create",
    destructive: false,
    implemented: true,
    reason: "test",
    ...overrides,
  };
}

function makePlan(actions: PlanAction[], overrides: Partial<DeploymentPlan> = {}): DeploymentPlan {
  return {
    schemaVersion: 1,
    generator: "kinova-planner/1",
    product: { name: "kinova", version: "0.1.0" },
    environment: "development",
    observedSource: "empty",
    actions,
    summary: { create: 0, update: 0, reuse: 0, skip: 0, provided: 0, blocked: 0, destructive: 0 },
    blocked: false,
    requiresConfirmation: false,
    ...overrides,
  };
}

function makeProvisioner(): Provisioner {
  return {
    createDatabase: vi.fn(async () => ({ uuid: "uuid-1" })),
    createBucket: vi.fn(async () => undefined),
    deployWorker: vi.fn(async (_accountId: string, worker: { id: string; version: string }) => ({
      version: worker.version,
      url: "https://core-api.family.workers.dev",
    })),
    uploadWorkerSecret: vi.fn(async () => undefined),
    applyMigrations: vi.fn(async () => ["0001_files"]),
  };
}

const actions: PlanAction[] = [
  planAction({ id: "core-db", type: "database", resourceName: "kinova-core" }),
  planAction({ id: "media", type: "bucket", resourceName: "kinova-media" }),
  planAction({ id: "core-api", type: "worker", resourceName: "core-api" }),
];

describe("applyPlan", () => {
  it("applies create actions and returns the worker URL", async () => {
    const provisioner = makeProvisioner();
    const result = await applyPlan(makePlan(actions), provisioner, { accountId: "acc-1" });

    expect(result.ok).toBe(true);
    expect(result.workerUrl).toBe("https://core-api.family.workers.dev");
    expect(result.applied.map((entry) => entry.status)).toEqual([
      "applied",
      "applied",
      "applied",
    ]);
    expect(provisioner.createDatabase).toHaveBeenCalledWith("acc-1", "kinova-core");
    expect(provisioner.createBucket).toHaveBeenCalledWith("acc-1", "kinova-media");
    expect(provisioner.deployWorker).toHaveBeenCalledWith("acc-1", {
      id: "core-api",
      version: "0.1.0",
    });
  });

  it("reuses and skips without calling the provisioner", async () => {
    const provisioner = makeProvisioner();
    const plan = makePlan([
      planAction({ id: "core-db", action: "reuse" }),
      planAction({ id: "media", type: "bucket", action: "skip" }),
    ]);
    const result = await applyPlan(plan, provisioner, { accountId: "acc-1" });

    expect(result.ok).toBe(true);
    expect(result.applied.map((entry) => entry.status)).toEqual(["reused", "skipped"]);
    expect(provisioner.createDatabase).not.toHaveBeenCalled();
    expect(provisioner.createBucket).not.toHaveBeenCalled();
  });

  it("treats provider-covered actions as skipped without touching the provisioner", async () => {
    const provisioner = makeProvisioner();
    const plan = makePlan([
      planAction({ id: "core-db", type: "database" }),
      planAction({ id: "media", type: "bucket", action: "provided" }),
    ]);
    const result = await applyPlan(plan, provisioner, { accountId: "acc-1" });

    expect(result.ok).toBe(true);
    expect(result.applied.map((entry) => entry.status)).toEqual(["applied", "skipped"]);
    expect(provisioner.createBucket).not.toHaveBeenCalled();
  });

  it("refuses blocked plans", async () => {
    const provisioner = makeProvisioner();
    const result = await applyPlan(makePlan(actions, { blocked: true }), provisioner, {
      accountId: "acc-1",
    });
    expect(result.ok).toBe(false);
    expect(result.failure?.code).toBe("plan-blocked");
    expect(provisioner.createDatabase).not.toHaveBeenCalled();
  });

  it("requires explicit confirmation for destructive plans", async () => {
    const provisioner = makeProvisioner();
    const plan = makePlan(actions, { requiresConfirmation: true });

    const refused = await applyPlan(plan, provisioner, { accountId: "acc-1" });
    expect(refused.ok).toBe(false);
    expect(refused.failure?.code).toBe("confirmation-required");

    const confirmed = await applyPlan(plan, provisioner, {
      accountId: "acc-1",
      confirmDestructive: true,
    });
    expect(confirmed.ok).toBe(true);
  });

  it("stops at the first failing action and reports it", async () => {
    const provisioner = makeProvisioner();
    vi.mocked(provisioner.deployWorker).mockRejectedValueOnce(new Error("wrangler failed"));

    const result = await applyPlan(makePlan(actions), provisioner, { accountId: "acc-1" });
    expect(result.ok).toBe(false);
    expect(result.failure?.code).toBe("action-failed");
    expect(result.failure?.actionId).toBe("core-api");
    expect(result.applied.map((entry) => entry.id)).toEqual(["core-db", "media"]);
  });

  it("rejects actions that are not implemented", async () => {
    const result = await applyPlan(
      makePlan([planAction({ id: "core-api", type: "worker", implemented: false })]),
      makeProvisioner(),
      { accountId: "acc-1" },
    );
    expect(result.ok).toBe(false);
    expect(result.failure?.code).toBe("action-failed");
  });

  it("uploads worker secrets before applying migrations after deployment", async () => {
    const provisioner = makeProvisioner();
    const result = await applyPlan(makePlan(actions), provisioner, {
      accountId: "acc-1",
      postDeploy: {
        workerId: "core-api",
        secrets: { KINOVA_ADMIN_TOKEN: "admin-token-123", GOOGLE_REFRESH_TOKEN: "refresh-123" },
        migrations: { databaseName: "kinova-core", directory: "/tmp/migrations" },
      },
    });

    expect(result.ok).toBe(true);
    expect(provisioner.uploadWorkerSecret).toHaveBeenNthCalledWith(
      1,
      "acc-1",
      "core-api",
      "KINOVA_ADMIN_TOKEN",
      "admin-token-123",
    );
    expect(provisioner.applyMigrations).toHaveBeenCalledWith(
      "acc-1",
      "kinova-core",
      "/tmp/migrations",
    );
    const calls = vi.mocked(provisioner.deployWorker).mock.invocationCallOrder[0];
    const secretCalls = vi.mocked(provisioner.uploadWorkerSecret).mock.invocationCallOrder;
    const migrationCall = vi.mocked(provisioner.applyMigrations).mock.invocationCallOrder[0];
    expect(calls).toBeLessThan(secretCalls[0]!);
    expect(secretCalls.every((order) => order < migrationCall!)).toBe(true);
    expect(result.postDeploy).toEqual({
      secrets: ["KINOVA_ADMIN_TOKEN", "GOOGLE_REFRESH_TOKEN"],
      migrations: ["0001_files"],
    });
  });

  it("redacts a failed secret value and stops before migrations", async () => {
    const provisioner = makeProvisioner();
    vi.mocked(provisioner.uploadWorkerSecret).mockRejectedValueOnce(
      new Error("rejected secret-value-123"),
    );
    const result = await applyPlan(makePlan(actions), provisioner, {
      accountId: "acc-1",
      postDeploy: {
        workerId: "core-api",
        secrets: { GOOGLE_CLIENT_SECRET: "secret-value-123" },
        migrations: { databaseName: "kinova-core", directory: "/tmp/migrations" },
      },
    });

    expect(result.ok).toBe(false);
    expect(result.failure?.actionId).toBe("worker-secret:GOOGLE_CLIENT_SECRET");
    expect(result.failure?.message).not.toContain("secret-value-123");
    expect(provisioner.applyMigrations).not.toHaveBeenCalled();
  });
});
