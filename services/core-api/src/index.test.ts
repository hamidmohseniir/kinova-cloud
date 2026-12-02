import { afterEach, describe, expect, it, vi } from "vitest";
import worker, { createWorker } from "./index.js";
import type { CoreApiEnv } from "./version.js";

const now = () => new Date("2026-12-02T00:00:00Z");

const baseEnv: CoreApiEnv = {
  SERVICE_VERSION: "0.1.0",
  GIT_SHA: "abc123",
  GIT_REF: "main",
  KINOVA_ENVIRONMENT: "test",
};

function request(path: string, method = "GET"): Request {
  return new Request(`https://core-api.test${path}`, { method });
}

function fakeDb(behavior: "ok" | "fail"): D1Database {
  return {
    prepare: () => ({
      first: async () => {
        if (behavior === "fail") throw new Error("database unavailable");
        return { ok: 1 };
      },
    }),
  } as unknown as D1Database;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("core-api worker", () => {
  it("responds to /health", async () => {
    const handler = createWorker({ now });
    const response = await handler.fetch(request("/health"), baseEnv);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      status: "ok",
      service: "kinova-core-api",
      version: "0.1.0",
      environment: "test",
      checkedAt: "2026-12-02T00:00:00.000Z",
    });
  });

  it("responds to /version with build metadata", async () => {
    const handler = createWorker({ now });
    const response = await handler.fetch(request("/version"), baseEnv);
    const body = (await response.json()) as Record<string, unknown>;
    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      service: "kinova-core-api",
      version: "0.1.0",
      apiVersion: 1,
      updateContractVersion: 1,
      build: { sha: "abc123", ref: "main", environment: "test" },
    });
  });

  it("reports readiness as unavailable without a database binding", async () => {
    const handler = createWorker({ now });
    const response = await handler.fetch(request("/ready"), baseEnv);
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      status: "not-ready",
      checks: { database: "unavailable" },
    });
  });

  it("reports readiness when the database check succeeds", async () => {
    const handler = createWorker({ now });
    const env: CoreApiEnv = { ...baseEnv, KINOVA_DB: fakeDb("ok") };
    const response = await handler.fetch(request("/ready"), env);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      status: "ready",
      checks: { database: "ok" },
    });
  });

  it("reports readiness failure when the database check throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const handler = createWorker({ now });
    const env: CoreApiEnv = { ...baseEnv, KINOVA_DB: fakeDb("fail") };
    const response = await handler.fetch(request("/ready"), env);
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      status: "not-ready",
      checks: { database: "failed" },
    });
  });

  it("rejects non-GET methods and unknown paths", async () => {
    const handler = createWorker({ now });
    const post = await handler.fetch(request("/health", "POST"), baseEnv);
    expect(post.status).toBe(405);
    expect(post.headers.get("allow")).toBe("GET");

    const missing = await handler.fetch(request("/nope"), baseEnv);
    expect(missing.status).toBe(404);
    await expect(missing.json()).resolves.toEqual({ error: "not_found" });
  });

  it("exports a default handler", async () => {
    expect(typeof worker.fetch).toBe("function");
  });
});
