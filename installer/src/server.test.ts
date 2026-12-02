import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CloudflareCredentials, DiagnosticsReport } from "@kinova/cloudflare";
import { startSetupServer, type RunningSetupServer, type SetupBackend } from "./server.js";
import type { CloudflareContext, DeployOutcome, PlanResult } from "./orchestrator.js";

const report: DiagnosticsReport = {
  authMode: "apiToken",
  credentialsValid: true,
  credentialStatus: "active",
  accounts: [
    {
      account: { id: "account-1", name: "Test Account" },
      permissions: [{ scope: "D1:Read", ok: true, message: "Access confirmed." }],
    },
  ],
  selectedAccountId: "account-1",
  problems: [],
};

const multiAccountReport: DiagnosticsReport = {
  authMode: "globalApiKey",
  credentialsValid: true,
  credentialStatus: "active",
  identity: { id: "user-1", email: "owner@example.test" },
  accounts: [
    {
      account: { id: "account-1", name: "One" },
      permissions: [{ scope: "D1:Read", ok: true, message: "Access confirmed." }],
    },
    {
      account: { id: "account-2", name: "Two" },
      permissions: [{ scope: "D1:Read", ok: true, message: "Access confirmed." }],
    },
  ],
  problems: [],
};

const planResult: PlanResult = {
  validation: {
    ok: true,
    issues: [],
    installerCompatible: true,
    compatibleInstaller: { min: "0.1.0" },
  },
  plan: {
    schemaVersion: 1,
    generator: "kinova-planner/1",
    product: { name: "kinova", version: "0.1.0" },
    environment: "development",
    observedSource: "empty",
    actions: [],
    summary: { create: 0, update: 0, reuse: 0, skip: 0, blocked: 0, destructive: 0 },
    blocked: false,
    requiresConfirmation: false,
  },
};

const deployOutcome: DeployOutcome = {
  ok: false,
  status: "failed",
  validation: planResult.validation,
  health: [],
  failure: { code: "credentials-required", message: "Validate Cloudflare credentials before deploying." },
};

let activeReport = report;
let lastCredentials: CloudflareCredentials | undefined;
let lastPlanContext: CloudflareContext | undefined;

const backend: SetupBackend = {
  async validateCloudflare(credentials) {
    lastCredentials = credentials;
    return activeReport;
  },
  async plan(_environment, context) {
    lastPlanContext = context;
    return planResult;
  },
  async deploy() {
    return deployOutcome;
  },
  async lastDeployment() {
    return null;
  },
  async updateCheck() {
    return {
      ok: true,
      checkedAt: "2026-12-02T00:00:00.000Z",
      installedVersion: "0.1.0",
      releasesConsidered: 0,
      skippedInvalid: 0,
      latest: null,
      compatibility: {
        status: "up-to-date",
        installedVersion: "0.1.0",
        latestVersion: null,
        required: false,
        minimumSupportedVersion: null,
        reasons: ["No published release metadata is available."],
      },
    };
  },
};

let server: RunningSetupServer;
let origin: string;

interface Session {
  cookie: string;
  csrf: string;
}

async function openSession(): Promise<Session> {
  const response = await fetch(`${origin}/api/session`);
  const payload = (await response.json()) as { csrf: string };
  const setCookie = response.headers.get("set-cookie") ?? "";
  const cookie = setCookie.split(";")[0] ?? "";
  return { cookie, csrf: payload.csrf };
}

function post(path: string, session: Session, body: unknown, extra: Record<string, string> = {}) {
  return fetch(`${origin}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin,
      cookie: session.cookie,
      "x-kinova-csrf": session.csrf,
      ...extra,
    },
    body: JSON.stringify(body),
  });
}

const tokenBody = { mode: "apiToken", token: "cf_test_token_123456" };

beforeAll(async () => {
  const uiDir = await mkdtemp(join(tmpdir(), "kinova-ui-"));
  await mkdir(uiDir, { recursive: true });
  await writeFile(join(uiDir, "index.html"), "<!doctype html><title>Kinova UI</title>", "utf8");
  server = await startSetupServer({
    repoRoot: uiDir,
    manifestPath: join(uiDir, "missing-manifest.json"),
    installerVersion: "0.1.0",
    port: 0,
    uiDir,
    backend,
  });
  origin = server.url;
});

afterAll(async () => {
  await server.close();
});

describe("setup server security", () => {
  it("creates a session with an HttpOnly SameSite cookie", async () => {
    const response = await fetch(`${origin}/api/session`);
    expect(response.status).toBe(200);
    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Strict");
    const payload = (await response.json()) as { csrf: string };
    expect(payload.csrf.length).toBeGreaterThan(20);
  });

  it("rejects state-changing requests without a session", async () => {
    const session = await openSession();
    const response = await fetch(`${origin}/api/cloudflare/validate`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin,
        "x-kinova-csrf": session.csrf,
      },
      body: JSON.stringify(tokenBody),
    });
    expect(response.status).toBe(401);
  });

  it("rejects a missing or invalid CSRF token", async () => {
    const session = await openSession();
    const missing = await fetch(`${origin}/api/cloudflare/validate`, {
      method: "POST",
      headers: { "content-type": "application/json", origin, cookie: session.cookie },
      body: JSON.stringify(tokenBody),
    });
    expect(missing.status).toBe(403);

    const wrong = await post("/api/cloudflare/validate", session, tokenBody, {
      "x-kinova-csrf": "wrong-token",
    });
    expect(wrong.status).toBe(403);
  });

  it("rejects cross-site origins", async () => {
    const session = await openSession();
    const response = await fetch(`${origin}/api/cloudflare/validate`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://evil.example",
        cookie: session.cookie,
        "x-kinova-csrf": session.csrf,
      },
      body: JSON.stringify(tokenBody),
    });
    expect(response.status).toBe(403);
  });

  it("validates an API token without echoing it back", async () => {
    activeReport = report;
    const session = await openSession();
    const token = "cf_super_secret_token_1234567890";
    const response = await post("/api/cloudflare/validate", session, {
      mode: "apiToken",
      token,
    });
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toContain(token);
    const payload = JSON.parse(text) as DiagnosticsReport;
    expect(payload.credentialsValid).toBe(true);
    expect(payload.accounts[0]?.account.id).toBe("account-1");
  });

  it("accepts a Global API Key without treating it as a bearer token", async () => {
    activeReport = report;
    const session = await openSession();
    const apiKey = "GlobalApiKeySuperSecret1234567890";
    const response = await post("/api/cloudflare/validate", session, {
      mode: "globalApiKey",
      email: "owner@example.test",
      apiKey,
    });
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toContain(apiKey);
    expect(lastCredentials).toEqual({
      mode: "globalApiKey",
      email: "owner@example.test",
      apiKey,
    });
  });

  it("rejects unknown authentication modes", async () => {
    const session = await openSession();
    const response = await post("/api/cloudflare/validate", session, { mode: "password" });
    expect(response.status).toBe(400);
  });

  it("requires an explicit account choice when several accounts are accessible", async () => {
    activeReport = multiAccountReport;
    const session = await openSession();
    const validated = await post("/api/cloudflare/validate", session, {
      mode: "globalApiKey",
      email: "owner@example.test",
      apiKey: "GlobalApiKeySuperSecret1234567890",
    });
    expect(validated.status).toBe(200);

    const selected = await post("/api/cloudflare/account", session, { accountId: "account-2" });
    expect(selected.status).toBe(200);
    expect(await selected.json()).toEqual({ selectedAccountId: "account-2" });

    const unknown = await post("/api/cloudflare/account", session, { accountId: "account-9" });
    expect(unknown.status).toBe(400);
  });

  it("passes session credentials and the selected account to plan", async () => {
    activeReport = multiAccountReport;
    const session = await openSession();
    await post("/api/cloudflare/validate", session, {
      mode: "globalApiKey",
      email: "owner@example.test",
      apiKey: "GlobalApiKeySuperSecret1234567890",
    });
    await post("/api/cloudflare/account", session, { accountId: "account-2" });
    const response = await post("/api/plan", session, { environment: "development" });
    expect(response.status).toBe(200);
    expect(lastPlanContext?.selectedAccountId).toBe("account-2");
    expect(lastPlanContext?.credentials?.mode).toBe("globalApiKey");
  });

  it("clears credentials from the session", async () => {
    activeReport = report;
    const session = await openSession();
    await post("/api/cloudflare/validate", session, tokenBody);
    const cleared = await post("/api/cloudflare/clear", session, {});
    expect(cleared.status).toBe(200);

    await post("/api/plan", session, { environment: "development" });
    expect(lastPlanContext?.credentials).toBeUndefined();
  });

  it("requires an explicit DEPLOY confirmation", async () => {
    const session = await openSession();
    const response = await post("/api/deploy", session, {
      environment: "development",
      confirmation: "yes",
    });
    expect(response.status).toBe(400);
  });

  it("serves the built UI and falls back to the SPA entry point", async () => {
    const root = await fetch(`${origin}/`);
    expect(root.status).toBe(200);
    expect(await root.text()).toContain("Kinova UI");
    const spa = await fetch(`${origin}/setup/review`);
    expect(spa.status).toBe(200);
    expect(await spa.text()).toContain("Kinova UI");
  });

  it("returns 404 for unknown API routes", async () => {
    const session = await openSession();
    const response = await fetch(`${origin}/api/unknown`, {
      headers: { cookie: session.cookie },
    });
    expect(response.status).toBe(404);
  });
});
