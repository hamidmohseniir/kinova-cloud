import { describe, expect, it } from "vitest";
import { CloudflareApi, CloudflareApiError, type FetchLike } from "./client.js";
import { CloudflareProvider } from "./provider.js";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789ABCD";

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

describe("CloudflareApi", () => {
  it("verifies tokens, discovers accounts, and reads inventory", async () => {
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

    const api = new CloudflareApi({ token: TOKEN, fetchImpl });
    const provider = new CloudflareProvider(api);

    await expect(provider.verifyToken()).resolves.toMatchObject({ status: "active" });
    await expect(provider.discoverAccount()).resolves.toEqual({ id: "acc-1", name: "Family" });
    await expect(provider.inventory("acc-1")).resolves.toEqual({
      databases: [{ name: "kinova-core", uuid: "db-uuid" }],
      buckets: [{ name: "kinova-media" }],
      workers: [{ name: "core-api" }],
    });
  });

  it("requires an explicit account when several are accessible", async () => {
    const api = new CloudflareApi({
      token: TOKEN,
      fetchImpl: fakeFetch(() =>
        envelope([
          { id: "acc-1", name: "One" },
          { id: "acc-2", name: "Two" },
        ]),
      ),
    });
    const provider = new CloudflareProvider(api);
    await expect(provider.discoverAccount()).rejects.toThrow(/multiple accounts/i);
    await expect(provider.discoverAccount("acc-2")).resolves.toEqual({ id: "acc-2", name: "Two" });
  });

  it("redacts the token from API errors", async () => {
    const api = new CloudflareApi({
      token: TOKEN,
      fetchImpl: fakeFetch(() => apiError(403, `Invalid token ${TOKEN}`)),
    });
    const error = await api.listAccounts().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CloudflareApiError);
    expect((error as Error).message).not.toContain(TOKEN);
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

    const provider = new CloudflareProvider(new CloudflareApi({ token: TOKEN, fetchImpl }));
    const report = await provider.diagnose();

    expect(report.tokenValid).toBe(true);
    expect(report.accounts).toHaveLength(1);
    const permissions = report.accounts[0]!.permissions;
    expect(permissions.find((p) => p.scope === "D1:Read")?.ok).toBe(false);
    expect(permissions.find((p) => p.scope === "Workers Scripts:Read")?.ok).toBe(true);
    expect(JSON.stringify(report)).not.toContain(TOKEN);
  });

  it("returns a clean report for invalid tokens", async () => {
    const provider = new CloudflareProvider(
      new CloudflareApi({
        token: TOKEN,
        fetchImpl: fakeFetch(() => apiError(400, "Invalid API Token")),
      }),
    );
    const report = await provider.diagnose();
    expect(report.tokenValid).toBe(false);
    expect(report.accounts).toHaveLength(0);
    expect(report.problems[0]).toContain("Invalid API Token");
  });
});
