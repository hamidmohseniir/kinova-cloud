import { describe, expect, it } from "vitest";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  CloudflareCredentials,
  DiagnoseOptions,
  DiagnosticsReport,
  Inventory,
  InventoryOptions,
  Provisioner,
} from "@kinova/cloudflare";
import type { Manifest } from "@kinova/manifest";
import { SetupOrchestrator, type ProviderFacade } from "./orchestrator.js";
import { FileStateStore } from "./state.js";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const credentials: CloudflareCredentials = {
  mode: "apiToken",
  token: "cf_test_token_123456",
};
const manifestPath = join(repoRoot, "deploy", "manifest.json");

function fakeDiagnostics(): DiagnosticsReport {
  return {
    tokenValid: true,
    tokenStatus: "active",
    accounts: [
      {
        account: { id: "account-1", name: "Test Account" },
        permissions: [{ scope: "D1:Read", ok: true, message: "Access confirmed." }],
      },
    ],
    problems: [],
  };
}

class FakeProvider implements ProviderFacade {
  readonly inventoryCalls: { accountId: string; options?: InventoryOptions }[] = [];
  readonly diagnoseOptions: (DiagnoseOptions | undefined)[] = [];
  readonly discoverAccountCalls: (string | undefined)[] = [];

  async diagnose(
    _preferredAccountId?: string,
    options?: DiagnoseOptions,
  ): Promise<DiagnosticsReport> {
    this.diagnoseOptions.push(options);
    return fakeDiagnostics();
  }

  async discoverAccount(preferredAccountId?: string): Promise<{ id: string; name: string }> {
    this.discoverAccountCalls.push(preferredAccountId);
    return { id: "account-1", name: "Test Account" };
  }

  async inventory(accountId: string, options?: InventoryOptions): Promise<Inventory> {
    this.inventoryCalls.push({ accountId, options });
    return { databases: [], buckets: [], workers: [] };
  }
}

class FakeProvisioner implements Provisioner {
  readonly calls: string[] = [];
  readonly secrets = new Map<string, string>();

  async createDatabase(_accountId: string, name: string): Promise<{ uuid: string }> {
    this.calls.push(`database:${name}`);
    return { uuid: "uuid-1" };
  }

  async createBucket(_accountId: string, name: string): Promise<void> {
    this.calls.push(`bucket:${name}`);
  }

  async deployWorker(
    _accountId: string,
    worker: { id: string; version: string },
  ): Promise<{ url?: string; version: string }> {
    this.calls.push(`worker:${worker.id}`);
    return { url: "https://core-api.example.workers.dev", version: worker.version };
  }

  async uploadWorkerSecret(
    _accountId: string,
    _workerId: string,
    name: string,
    value: string,
  ): Promise<void> {
    this.calls.push(`secret:${name}`);
    this.secrets.set(name, value);
  }

  async applyMigrations(_accountId: string, databaseName: string): Promise<string[]> {
    this.calls.push(`migrations:${databaseName}`);
    return ["0001_files"];
  }
}

async function makeOrchestrator(options: {
  provisioner?: FakeProvisioner;
  fetchImpl?: typeof fetch;
  preferredAccountId?: string;
  storageProvider?: "googleDrive" | "r2";
} = {}) {
  const directory = await mkdtemp(join(tmpdir(), "kinova-orchestrator-"));
  const provider = new FakeProvider();
  const provisioner = options.provisioner ?? new FakeProvisioner();
  const orchestrator = new SetupOrchestrator({
    repoRoot,
    manifestPath,
    installerVersion: "0.1.0",
    ...(options.preferredAccountId ? { preferredAccountId: options.preferredAccountId } : {}),
    ...(options.storageProvider ? { storageProvider: options.storageProvider } : {}),
    createDiagnostics: () => provider,
    createBundle: (_credentials: CloudflareCredentials, _manifest: Manifest) => ({ provider, provisioner }),
    fetchImpl:
      options.fetchImpl ??
      (async () => new Response(JSON.stringify({ ok: true }), { status: 200 })),
    stateStore: new FileStateStore(directory),
  });
  return { orchestrator, provider, provisioner, directory };
}

describe("SetupOrchestrator", () => {
  it("validates the checked-in manifest and plans without a token using empty observed state", async () => {
    const { orchestrator } = await makeOrchestrator();
    const result = await orchestrator.plan("development");
    expect(result.validation.ok).toBe(true);
    expect(result.plan).not.toBeNull();
    expect(result.plan?.observedSource).toBe("empty");
    expect(result.plan?.actions.map((action) => action.id)).toContain("core-api");
    expect(result.plan?.actions.find((action) => action.id === "media")?.action).toBe(
      "provided",
    );
  });

  it("keeps the R2 checks when R2 is the selected storage provider", async () => {
    const { orchestrator, provider } = await makeOrchestrator({ storageProvider: "r2" });
    const report = await orchestrator.validateCloudflare(credentials);
    expect(report.tokenValid).toBe(true);
    expect(provider.diagnoseOptions).toEqual([{ checkR2: true }]);
    const result = await orchestrator.plan("development", { credentials });
    expect(provider.inventoryCalls).toEqual([
      { accountId: "account-1", options: { buckets: true } },
    ]);
    expect(result.plan?.actions.find((action) => action.id === "media")?.action).toBe(
      "create",
    );
  });

  it("uses live inventory after the token is validated", async () => {
    const { orchestrator, provider } = await makeOrchestrator();
    const report = await orchestrator.validateCloudflare(credentials);
    expect(report.tokenValid).toBe(true);
    expect(provider.diagnoseOptions).toEqual([{ checkR2: false }]);
    const result = await orchestrator.plan("development", { credentials });
    expect(result.plan?.observedSource).toBe("cloudflare");
    expect(provider.inventoryCalls).toEqual([
      { accountId: "account-1", options: { buckets: false } },
    ]);
  });

  it("passes the configured account ID to account discovery", async () => {
    const { orchestrator, provider } = await makeOrchestrator({
      preferredAccountId: "account-2",
    });
    await orchestrator.validateCloudflare(credentials);
    const result = await orchestrator.plan("development", { credentials });
    expect(result.plan?.observedSource).toBe("cloudflare");
    expect(provider.discoverAccountCalls).toEqual(["account-2"]);
  });

  it("refuses to deploy without explicit confirmation", async () => {
    const { orchestrator } = await makeOrchestrator();
    const outcome = await orchestrator.deploy(
      "development",
      {
        confirmation: "yes",
        confirmDestructive: false,
      },
      { credentials },
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.failure?.code).toBe("confirmation-required");
  });

  it("requires validated credentials before deploying", async () => {
    const { orchestrator } = await makeOrchestrator();
    const outcome = await orchestrator.deploy("development", {
      confirmation: "DEPLOY",
      confirmDestructive: false,
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.failure?.code).toBe("credentials-required");
  });

  it("applies the plan, runs real health checks, and records the deployment", async () => {
    const { orchestrator, provisioner } = await makeOrchestrator();
    const outcome = await orchestrator.deploy(
      "development",
      {
        confirmation: "DEPLOY",
        confirmDestructive: false,
      },
      {
        credentials,
        adminToken: "admin-token-for-tests",
        storageSecrets: {
          clientId: "client-id.apps.googleusercontent.com",
          clientSecret: "client-secret-for-tests",
          refreshToken: "refresh-token-for-tests",
        },
      },
    );

    expect(outcome.ok).toBe(true);
    expect(outcome.status).toBe("deployed");
    expect(outcome.workerUrl).toBe("https://core-api.example.workers.dev");
    expect(outcome.health).toHaveLength(2);
    expect(outcome.health.every((check) => check.ok)).toBe(true);
    expect(provisioner.calls).toEqual([
      "database:kinova-core-dev",
      "worker:core-api",
      "secret:KINOVA_ADMIN_TOKEN",
      "secret:GOOGLE_CLIENT_ID",
      "secret:GOOGLE_CLIENT_SECRET",
      "secret:GOOGLE_REFRESH_TOKEN",
      "migrations:kinova-core-dev",
    ]);
    expect(provisioner.secrets.get("GOOGLE_REFRESH_TOKEN")).toBe("refresh-token-for-tests");
    expect(outcome.apply?.postDeploy).toEqual({
      secrets: [
        "KINOVA_ADMIN_TOKEN",
        "GOOGLE_CLIENT_ID",
        "GOOGLE_CLIENT_SECRET",
        "GOOGLE_REFRESH_TOKEN",
      ],
      migrations: ["0001_files"],
    });

    const record = await orchestrator.lastDeployment();
    expect(record?.environment).toBe("development");
    expect(record?.status).toBe("deployed");
    expect(record?.workerUrl).toBe("https://core-api.example.workers.dev");
  });

  it("reports degraded when a health check fails", async () => {
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = String(input);
      const status = url.endsWith("/ready") ? 503 : 200;
      return new Response("{}", { status });
    }) as typeof fetch;
    const { orchestrator } = await makeOrchestrator({ fetchImpl });
    const outcome = await orchestrator.deploy(
      "development",
      {
        confirmation: "DEPLOY",
        confirmDestructive: false,
      },
      { credentials },
    );
    expect(outcome.status).toBe("degraded");
    expect(outcome.ok).toBe(false);
    expect(outcome.health.find((check) => check.path === "/ready")?.ok).toBe(false);
  });

  it("checks GitHub releases with an injected fetch and installed version", async () => {
    const fetchImpl = (async () =>
      new Response(
        JSON.stringify([
          {
            tag_name: "v0.2.0",
            draft: false,
            prerelease: false,
            html_url: "https://example.test/releases/v0.2.0",
            body: "Notes",
            published_at: "2026-11-01T00:00:00Z",
          },
        ]),
        { status: 200 },
      )) as typeof fetch;
    const { orchestrator } = await makeOrchestrator({ fetchImpl });
    const result = await orchestrator.updateCheck("0.1.0");
    expect(result.ok).toBe(true);
    expect(result.latest?.version).toBe("0.2.0");
    expect(result.compatibility.status).toBe("update-available");
  });
});
