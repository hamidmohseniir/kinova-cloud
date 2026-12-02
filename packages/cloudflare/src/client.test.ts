import { describe, expect, it } from "vitest";
import { CloudflareApi, type FetchLike } from "./client.js";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789ABCD";

function envelope(result: unknown): Response {
  return new Response(JSON.stringify({ success: true, result }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

describe("CloudflareApi worker secrets and D1", () => {
  it("uploads a worker secret as multipart form data", async () => {
    const captured: { url: string; init: RequestInit | undefined }[] = [];
    const fetchImpl: FetchLike = async (url, init) => {
      captured.push({ url, init });
      return envelope({ name: "GOOGLE_REFRESH_TOKEN", type: "secret_text" });
    };
    const client = new CloudflareApi({
      credentials: { mode: "apiToken", token: TOKEN },
      fetchImpl,
    });

    await client.putWorkerSecret("acc-1", "core-api", "GOOGLE_REFRESH_TOKEN", "refresh-1");

    const request = captured[0]!;
    expect(request.url).toBe(
      "https://api.cloudflare.com/client/v4/accounts/acc-1/workers/scripts/core-api/secrets",
    );
    expect(request.init?.method).toBe("PUT");
    const headers = request.init?.headers as Record<string, string>;
    expect(headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(headers["content-type"]).toMatch(/^multipart\/form-data; boundary=----kinova/);
    const body = String(request.init?.body);
    expect(body).toContain('name="name"\r\n\r\nGOOGLE_REFRESH_TOKEN');
    expect(body).toContain('name="text"\r\n\r\nrefresh-1');
    expect(body).toContain('name="type"\r\n\r\nsecret_text');
  });

  it("queries D1 with SQL and bound parameters", async () => {
    const captured: { url: string; init: RequestInit | undefined }[] = [];
    const fetchImpl: FetchLike = async (url, init) => {
      captured.push({ url, init });
      return envelope([{ results: [{ version: "0001_files" }], success: true }]);
    };
    const client = new CloudflareApi({
      credentials: { mode: "apiToken", token: TOKEN },
      fetchImpl,
    });

    const result = await client.queryD1("acc-1", "db-uuid", "SELECT version FROM t", ["a"]);

    expect(captured[0]!.url).toBe(
      "https://api.cloudflare.com/client/v4/accounts/acc-1/d1/database/db-uuid/query",
    );
    expect(JSON.parse(String(captured[0]!.init?.body))).toEqual({
      sql: "SELECT version FROM t",
      params: ["a"],
    });
    expect(result[0]?.results?.[0]?.version).toBe("0001_files");
  });

  it("does not leak the API token in upload failures", async () => {
    const fetchImpl: FetchLike = async () =>
      new Response(
        JSON.stringify({
          success: false,
          errors: [{ code: 10000, message: `Authentication error for ${TOKEN}` }],
          result: null,
        }),
        { status: 403, headers: { "content-type": "application/json" } },
      );
    const client = new CloudflareApi({
      credentials: { mode: "apiToken", token: TOKEN },
      fetchImpl,
    });

    await expect(client.putWorkerSecret("acc-1", "core-api", "SECRET", "value")).rejects.toThrow(
      /\[REDACTED\]/,
    );
  });
});
