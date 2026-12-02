import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { Environment, WorkerComponent } from "@kinova/manifest";
import {
  buildCloudflareEnv,
  WranglerWorkerDeployer,
  type ProcessRunner,
  type ResourceLookup,
} from "./wrangler.js";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789ABCD";

const worker: WorkerComponent = {
  id: "core-api",
  kind: "worker",
  version: "0.1.0",
  entry: "services/core-api/src/index.ts",
  compatibilityDate: "2026-12-01",
  dependsOn: [],
  bindings: [
    { type: "d1", name: "KINOVA_DB", database: "core-db" },
    { type: "r2", name: "KINOVA_MEDIA", bucket: "media" },
  ],
  healthPath: "/health",
  readyPath: "/ready",
};

const environment: Environment = {
  description: "",
  disabled: [],
  workers: [worker],
  databases: [
    {
      id: "core-db",
      kind: "database",
      version: "0.1.0",
      databaseName: "kinova-core",
      migrationsDir: "services/core-api/migrations",
      schemaVersion: 0,
    },
  ],
  buckets: [
    { id: "media", kind: "bucket", version: "0.1.0", bucketName: "kinova-media", access: "private" },
  ],
  secrets: [],
  migrations: { directory: "services/core-api/migrations", version: 0 },
  healthChecks: [],
};

const lookup: ResourceLookup = {
  listD1Databases: async () => [{ uuid: "d1-uuid-123", name: "kinova-core" }],
  listR2Buckets: async () => [{ name: "kinova-media" }],
};

describe("WranglerWorkerDeployer", () => {
  it("generates a bound wrangler config and extracts the deployed URL", async () => {
    const stateDir = await mkdtemp(join(tmpdir(), "kinova-wrangler-"));
    const runner: ProcessRunner = vi.fn(async () => ({
      code: 0,
      stdout: "Uploaded core-api\nDeployed to https://core-api.family.workers.dev",
      stderr: "",
    }));

    try {
      const deployer = new WranglerWorkerDeployer({
        cwd: stateDir,
        stateDir,
        credentials: { mode: "apiToken", token: TOKEN },
        environmentName: "development",
        environment,
        worker,
        resources: lookup,
        runner,
        wranglerCliPath: "/test/wrangler-cli.js",
      });

      const result = await deployer.deploy("acc-1", { id: "core-api", version: "0.1.0" });
      expect(result).toEqual({ version: "0.1.0", url: "https://core-api.family.workers.dev" });

      const config = JSON.parse(
        await readFile(join(stateDir, "wrangler.development.json"), "utf8"),
      ) as {
        name: string;
        d1_databases: { database_id: string; binding: string }[];
        r2_buckets: { bucket_name: string }[];
      };
      expect(config.name).toBe("core-api");
      expect(config.d1_databases[0]).toMatchObject({
        binding: "KINOVA_DB",
        database_id: "d1-uuid-123",
      });
      expect(config.r2_buckets[0]?.bucket_name).toBe("kinova-media");

      const [, args, options] = vi.mocked(runner).mock.calls[0]!;
      expect(args[0]).toBe("/test/wrangler-cli.js");
      expect(args[1]).toBe("deploy");
      expect(args[2]).toBe("--config");
      expect(args[3]).toMatch(/wrangler\.development\.json$/);
      expect(options.env.CLOUDFLARE_API_TOKEN).toBe(TOKEN);
      expect(options.env.CLOUDFLARE_ACCOUNT_ID).toBe("acc-1");
    } finally {
      await rm(stateDir, { recursive: true, force: true });
    }
  });

  it("skips the R2 bucket lookup for workers without R2 bindings", async () => {
    const stateDir = await mkdtemp(join(tmpdir(), "kinova-wrangler-"));
    const listR2Buckets = vi.fn(async () => {
      throw new Error("R2 must not be queried when no binding uses it");
    });
    const workerWithoutBuckets: WorkerComponent = {
      ...worker,
      bindings: [{ type: "d1", name: "KINOVA_DB", database: "core-db" }],
    };
    try {
      const deployer = new WranglerWorkerDeployer({
        cwd: stateDir,
        stateDir,
        credentials: { mode: "apiToken", token: TOKEN },
        environmentName: "development",
        environment: { ...environment, buckets: [] },
        worker: workerWithoutBuckets,
        resources: {
          listD1Databases: async () => [{ uuid: "d1-uuid-123", name: "kinova-core" }],
          listR2Buckets,
        },
        runner: async () => ({ code: 0, stdout: "Deployed to https://core-api.family.workers.dev", stderr: "" }),
        wranglerCliPath: "/test/wrangler-cli.js",
      });

      await expect(
        deployer.deploy("acc-1", { id: "core-api", version: "0.1.0" }),
      ).resolves.toMatchObject({ version: "0.1.0" });
      expect(listR2Buckets).not.toHaveBeenCalled();
      const config = JSON.parse(
        await readFile(join(stateDir, "wrangler.development.json"), "utf8"),
      ) as { r2_buckets?: unknown };
      expect(config.r2_buckets).toBeUndefined();
    } finally {
      await rm(stateDir, { recursive: true, force: true });
    }
  });

  it("uses Global API Key environment variables without passing the key as a token", () => {
    const env = buildCloudflareEnv(
      {
        PATH: "/bin",
        CLOUDFLARE_API_TOKEN: "previous-token",
        CF_API_KEY: "previous-key",
        CLOUDFLARE_EMAIL: "previous@example.test",
      },
      { mode: "globalApiKey", email: "owner@example.test", apiKey: "GlobalKeyAbCdEf" },
      "acc-1",
    );
    expect(env.CLOUDFLARE_API_KEY).toBe("GlobalKeyAbCdEf");
    expect(env.CLOUDFLARE_EMAIL).toBe("owner@example.test");
    expect(env.CLOUDFLARE_API_TOKEN).toBeUndefined();
    expect(env.CF_API_KEY).toBeUndefined();
    expect(env.CLOUDFLARE_ACCOUNT_ID).toBe("acc-1");
  });

  it("removes inherited Global API Key variables when using an API token", () => {
    const env = buildCloudflareEnv(
      { CLOUDFLARE_API_KEY: "old", CLOUDFLARE_EMAIL: "old@example.test" },
      { mode: "apiToken", token: TOKEN },
      "acc-1",
    );
    expect(env.CLOUDFLARE_API_TOKEN).toBe(TOKEN);
    expect(env.CLOUDFLARE_API_KEY).toBeUndefined();
    expect(env.CLOUDFLARE_EMAIL).toBeUndefined();
  });

  it("fails when a referenced database cannot be resolved", async () => {
    const stateDir = await mkdtemp(join(tmpdir(), "kinova-wrangler-"));
    try {
      const deployer = new WranglerWorkerDeployer({
        cwd: stateDir,
        stateDir,
        credentials: { mode: "apiToken", token: TOKEN },
        environmentName: "development",
        environment,
        worker,
        resources: { listD1Databases: async () => [], listR2Buckets: async () => [] },
        runner: async () => ({ code: 0, stdout: "", stderr: "" }),
      });
      await expect(
        deployer.deploy("acc-1", { id: "core-api", version: "0.1.0" }),
      ).rejects.toThrow(/was not found after provisioning/);
    } finally {
      await rm(stateDir, { recursive: true, force: true });
    }
  });

  it("throws a redacted error when Wrangler fails", async () => {
    const stateDir = await mkdtemp(join(tmpdir(), "kinova-wrangler-"));
    try {
      const deployer = new WranglerWorkerDeployer({
        cwd: stateDir,
        stateDir,
        credentials: { mode: "apiToken", token: TOKEN },
        environmentName: "development",
        environment,
        worker,
        resources: lookup,
        runner: async () => ({
          code: 1,
          stdout: "",
          stderr: `Authentication error for token ${TOKEN}`,
        }),
      });

      const error = await deployer
        .deploy("acc-1", { id: "core-api", version: "0.1.0" })
        .catch((caught: unknown) => caught);
      expect((error as Error).message).not.toContain(TOKEN);
      expect((error as Error).message).toContain("[REDACTED]");
    } finally {
      await rm(stateDir, { recursive: true, force: true });
    }
  });
});
