import { describe, expect, it, vi } from "vitest";
import {
  CloudflareApi,
  CloudflareApiError,
  type CloudflareCredentials,
  type FetchLike,
} from "./client.js";
import { CloudflareProvider } from "./provider.js";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789ABCD";
const API_KEY = "GlobalApiKeyAbCdEfGhIjKlMnOpQrStUvWxYz";
const EMAIL = "owner@example.test";

const tokenCredentials: CloudflareCredentials = { mode: "apiToken", token: TOKEN };
const globalCredentials: CloudflareCredentials = {
  mode: "globalApiKey",
  email: EMAIL,
  apiKey: API_KEY,
};

function envelope(result: unknown, success = true) {
  return new Response(JSON.stringify({ success, result }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function apiError(status: number, message: string) {
  return new Response(
    JSON.stringify({ success: false, errors: [{ code: 10000, message }], result: null }),
    { status, headers: { "content-type": "application/json" } },
  );
}

function fakeFetch(handler: (path: string) => Response): FetchLike {
  return async (url) => handler(new URL(url).pathname);
}

function api(credentials: CloudflareCredentials, fetchImpl: FetchLike): CloudflareApi {
  return new CloudflareApi({ credentials, fetchImpl });
}

describe("CloudflareApi", () => {
  it("verifies API tokens with bearer auth, discovers accounts, and reads inventory", async () => {
    const fetchImpl = fakeFetch((path) => {
      if (path === "/client/v4/user/tokens/verify") {
        return envelope({ id: "token-id", status: "active" });
      }
      if (path === "/client/v4/accounts") {
        return envelope([{ id: "acc-1", name: "Family" }]);
      }
      if (path === "/client/v4/accounts/acc-1/d1/database") {
        return envelope([{ uuid: "db-uuid", name: "kinova-core" }]);
      }
      if (path === "/client/v4/accounts/acc-1/r2/buckets") {
        return envelope({ buckets: [{ name: "kinova-media" }] });
      }
      if (path === "/client/v4/accounts/acc-1/workers/scripts") {
        return envelope([{ id: "core-api", modified_on: "2026-12-01T00:00:00Z" }]);
      }
      return apiError(404, `Unknown route ${path}`);
    });

    const client = api(tokenCredentials, fetchImpl);
    const provider = new CloudflareProvider(client);

    await expect(provider.verifyCredentials()).resolves.toMatchObject({
      mode: "apiToken",
      status: "active",
    });
    await expect(provider.discoverAccount()).resolves.toEqual({ id: "acc-1", name: "Family" });
    await expect(provider.inventory("acc-1")).resolves.toEqual({
      databases: [{ name: "kinova-core", uuid: "db-uuid" }],
      buckets: [{ name: "kinova-media" }],
      workers: [{ name: "core-api" }],
    });
  });

  it("validates a Global API Key against /user with X-Auth-Email and X-Auth-Key", async () => {
    const seen: { path: string; headers: Record<string, string> }[] = [];
    const fetchImpl: FetchLike = async (url, init) => {
      const path = new URL(url).pathname.replace("/client/v4", "");
      seen.push({ path, headers: { ...(init?.headers as Record<string, string>) } });
      if (path === "/user") {
        return envelope({ id: "user-1", email: EMAIL });
      }
      if (path === "/accounts") {
        return envelope([{ id: "acc-1", name: "Family" }]);
      }
      if (path === "/accounts/acc-1/workers/scripts") return envelope([]);
      if (path === "/accounts/acc-1/d1/database") return envelope([]);
      if (path === "/accounts/acc-1/r2/buckets") return envelope({ buckets: [] });
      return apiError(404, `Unknown route ${path}`);
    };

    const provider = new CloudflareProvider(api(globalCredentials, fetchImpl));
    const report = await provider.diagnose();

    const userCall = seen.find((entry) => entry.path === "/user");
    expect(userCall?.headers["x-auth-email"]).toBe(EMAIL);
    expect(userCall?.headers["x-auth-key"]).toBe(API_KEY);
    expect(userCall?.headers.authorization).toBeUndefined();
    expect(report.authMode).toBe("globalApiKey");
    expect(report.credentialsValid).toBe(true);
    expect(report.identity).toEqual({ id: "user-1", email: EMAIL });
    expect(report.selectedAccountId).toBe("acc-1");
    expect(seen.some((entry) => entry.path === "/user/tokens/verify")).toBe(false);
  });

  it("rejects using a Global API Key with token-only verification", async () => {
    const fetchImpl = vi.fn<FetchLike>();
    const client = api(globalCredentials, fetchImpl);
    await expect(client.verifyToken()).rejects.toThrow(/API token verification requires API token/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects using an API token with Global API Key verification", async () => {
    const fetchImpl = vi.fn<FetchLike>();
    const client = api(tokenCredentials, fetchImpl);
    await expect(client.verifyGlobalApiKey()).rejects.toThrow(
      /Global API Key verification requires Global API Key/,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects malformed credentials before any request", () => {
    const fetchImpl = vi.fn<FetchLike>();
    expect(
      () =>
        new CloudflareApi({
          credentials: { mode: "globalApiKey", email: "not-an-email", apiKey: API_KEY },
          fetchImpl,
        }),
    ).toThrow(/valid Cloudflare account email/);
    expect(
      () =>
        new CloudflareApi({
          credentials: { mode: "globalApiKey", email: EMAIL, apiKey: "short" },
          fetchImpl,
        }),
    ).toThrow(/Global API Key is required/);
    expect(
      () => new CloudflareApi({ credentials: { mode: "apiToken", token: "short" }, fetchImpl }),
    ).toThrow(/API token is required/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("selects a single account and requires an explicit choice when several exist", async () => {
    const fetchImpl = fakeFetch((path) => {
      if (path === "/client/v4/user/tokens/verify") {
        return envelope({ id: "token-id", status: "active" });
      }
      if (path === "/client/v4/accounts") {
        return envelope([
          { id: "acc-1", name: "One" },
          { id: "acc-2", name: "Two" },
        ]);
      }
      if (path.endsWith("/workers/scripts")) return envelope([]);
      if (path.endsWith("/d1/database")) return envelope([]);
      if (path.endsWith("/r2/buckets")) return envelope({ buckets: [] });
      return apiError(404, `Unknown route ${path}`);
    });
    const provider = new CloudflareProvider(api(tokenCredentials, fetchImpl));

    const report = await provider.diagnose();
    expect(report.selectedAccountId).toBeUndefined();
    expect(report.accounts).toHaveLength(2);

    const preferred = await provider.diagnose("acc-2");
    expect(preferred.selectedAccountId).toBe("acc-2");

    const unavailable = await provider.diagnose("acc-9");
    expect(unavailable.selectedAccountId).toBeUndefined();
    expect(unavailable.problems.join(" ")).toMatch(/acc-9 is not accessible/);

    await expect(provider.discoverAccount()).rejects.toThrow(/multiple accounts/i);
    await expect(provider.discoverAccount("acc-2")).resolves.toEqual({ id: "acc-2", name: "Two" });
  });

  it("redacts the API token from API errors", async () => {
    const client = api(
      tokenCredentials,
      fakeFetch(() => apiError(403, `Invalid token ${TOKEN}`)),
    );
    const error = await client.listAccounts().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CloudflareApiError);
    expect((error as Error).message).not.toContain(TOKEN);
    expect((error as Error).message).toContain("[REDACTED]");
  });

  it("redacts the Global API Key from API errors", async () => {
    const client = api(
      globalCredentials,
      fakeFetch(() => apiError(403, `Authentication failed for key ${API_KEY}`)),
    );
    const error = await client.listAccounts().catch((caught: unknown) => caught);
    expect((error as Error).message).not.toContain(API_KEY);
    expect((error as Error).message).toContain("[REDACTED]");
  });

  it("reports permission diagnostics without leaking credentials", async () => {
    const fetchImpl = fakeFetch((path) => {
      if (path === "/client/v4/user/tokens/verify") {
        return envelope({ id: "token-id", status: "active" });
      }
      if (path === "/client/v4/accounts") {
        return envelope([{ id: "acc-1", name: "Family" }]);
      }
      if (path === "/client/v4/accounts/acc-1/workers/scripts") {
        return envelope([{ id: "core-api" }]);
      }
      if (path === "/client/v4/accounts/acc-1/d1/database") {
        return apiError(403, `Missing D1 permission for ${TOKEN}`);
      }
      if (path === "/client/v4/accounts/acc-1/r2/buckets") {
        return envelope({ buckets: [] });
      }
      return apiError(404, "unknown");
    });

    const report = await new CloudflareProvider(api(tokenCredentials, fetchImpl)).diagnose();

    expect(report.credentialsValid).toBe(true);
    expect(report.accounts).toHaveLength(1);
    const permissions = report.accounts[0]!.permissions;
    expect(permissions.find((permission) => permission.scope === "D1:Read")?.ok).toBe(false);
    expect(permissions.find((permission) => permission.scope === "Workers Scripts:Read")?.ok).toBe(
      true,
    );
    expect(JSON.stringify(report)).not.toContain(TOKEN);
  });

  it("skips R2 reads when only Google Drive storage is used", async () => {
    const seen: string[] = [];
    const fetchImpl = fakeFetch((path) => {
      seen.push(path);
      if (path === "/client/v4/user/tokens/verify") {
        return envelope({ id: "token-id", status: "active" });
      }
      if (path === "/client/v4/accounts") {
        return envelope([{ id: "acc-1", name: "Family" }]);
      }
      if (path.endsWith("/workers/scripts")) return envelope([]);
      if (path.endsWith("/d1/database")) return envelope([]);
      if (path.endsWith("/r2/buckets")) {
        return apiError(403, "Please enable R2 through the Cloudflare Dashboard.");
      }
      return apiError(404, `Unknown route ${path}`);
    });
    const provider = new CloudflareProvider(api(tokenCredentials, fetchImpl));

    const report = await provider.diagnose(undefined, { checkR2: false });
    expect(report.credentialsValid).toBe(true);
    expect(report.accounts[0]!.permissions.map((permission) => permission.scope)).toEqual([
      "Workers Scripts:Read",
      "D1:Read",
    ]);

    await expect(provider.inventory("acc-1", { buckets: false })).resolves.toEqual({
      databases: [],
      buckets: [],
      workers: [],
    });
    expect(seen.some((path) => path.endsWith("/r2/buckets"))).toBe(false);
  });

  it("keeps the R2 checks when buckets are enabled", async () => {
    const fetchImpl = fakeFetch((path) => {
      if (path === "/client/v4/user/tokens/verify") {
        return envelope({ id: "token-id", status: "active" });
      }
      if (path === "/client/v4/accounts") {
        return envelope([{ id: "acc-1", name: "Family" }]);
      }
      if (path.endsWith("/workers/scripts")) return envelope([]);
      if (path.endsWith("/d1/database")) return envelope([]);
      if (path.endsWith("/r2/buckets")) {
        return apiError(403, "Please enable R2 through the Cloudflare Dashboard.");
      }
      return apiError(404, "unknown");
    });
    const provider = new CloudflareProvider(api(tokenCredentials, fetchImpl));

    const report = await provider.diagnose();
    const r2 = report.accounts[0]!.permissions.find(
      (permission) => permission.scope === "Workers R2 Storage:Read",
    );
    expect(r2?.ok).toBe(false);
    await expect(provider.inventory("acc-1", { buckets: true })).rejects.toThrow(/enable R2/);
  });

  it("returns a clean report for invalid credentials", async () => {
    const provider = new CloudflareProvider(
      api(tokenCredentials, fakeFetch(() => apiError(400, "Invalid API Token"))),
    );
    const report = await provider.diagnose();
    expect(report.credentialsValid).toBe(false);
    expect(report.accounts).toHaveLength(0);
    expect(report.problems[0]).toContain("Invalid API Token");
  });

  it("reports network failures without throwing from diagnostics", async () => {
    const provider = new CloudflareProvider(
      api(globalCredentials, async () => {
        throw new Error("socket closed");
      }),
    );
    const report = await provider.diagnose();
    expect(report.credentialsValid).toBe(false);
    expect(report.problems[0]).toContain("Could not reach the Cloudflare API");
  });
});
