import { afterEach, describe, expect, it } from "vitest";
import { ADMIN_EMAIL, ADMIN_PASSWORD, createTestApp, type TestApp } from "../testing/harness.js";

let app: TestApp | null = null;

afterEach(() => {
  app?.close();
  app = null;
});

function cookieValue(headers: Headers): string | null {
  const setCookie = headers.get("set-cookie");
  if (!setCookie) return null;
  const match = /kinova_refresh=([^;]*)/.exec(setCookie);
  return match?.[1] ?? null;
}

describe("public installation discovery", () => {
  it("exposes a stable public identity without secrets", async () => {
    app = createTestApp({ KINOVA_PUBLIC_API_URL: "https://cloud.example.test" });
    const first = await app.request("GET", "/api/v1/setup/public-config");
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({
      schemaVersion: 1,
      apiVersion: "v1",
      apiBaseUrl: "https://cloud.example.test",
      setup: { completed: false },
    });
    expect(first.body.data.installationId).toMatch(/^kin_[A-Za-z0-9_-]{16,}$/);
    expect(first.body.data.capabilities).toMatchObject({
      messaging: true,
      files: true,
      directUpload: false,
      scheduledJobs: false,
    });
    expect(first.body.data.auth).toMatchObject({
      login: true,
      refreshCookie: true,
      reauth: true,
    });

    const serialized = JSON.stringify(first.body);
    expect(serialized).not.toContain(ADMIN_PASSWORD);
    expect(serialized).not.toContain("KINOVA_");
    expect(serialized).not.toContain("password");
    expect(serialized).not.toContain("publicKey");
    expect(serialized).not.toContain("token");

    const second = await app.request("GET", "/api/v1/setup/public-config");
    expect(second.body.data.installationId).toBe(first.body.data.installationId);

    await app.bootstrap();
    const afterSetup = await app.request("GET", "/api/v1/setup/public-config");
    expect(afterSetup.body.data.installationId).toBe(first.body.data.installationId);
    expect(afterSetup.body.data.setup.completed).toBe(true);
  });

  it("rejects unsafe canonical API URLs instead of echoing them", async () => {
    const cases = [
      "http://cloud.example.test",
      "https://user:pass@cloud.example.test",
      "https://cloud.example.test/api",
      "https://cloud.example.test/?next=evil",
      "javascript:alert(1)",
    ];
    for (const value of cases) {
      app?.close();
      app = createTestApp({ KINOVA_PUBLIC_API_URL: value });
      const response = await app.request("GET", "/api/v1/setup/public-config");
      expect(response.status).toBe(200);
      expect(response.body.data.apiBaseUrl).toBeNull();
    }
  });
});

describe("cookie refresh sessions", () => {
  it("issues an HttpOnly refresh cookie on login and rotates it", async () => {
    app = createTestApp();
    await app.bootstrap();
    const login = await app.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    expect(login.status).toBe(200);
    const cookie = cookieValue(login.headers);
    expect(cookie).toMatch(/^kvr_/);
    expect(login.headers.get("set-cookie")).toContain("HttpOnly");
    expect(login.headers.get("set-cookie")).toContain("Path=/api/v1/auth");

    const refreshed = await app.request("POST", "/api/v1/auth/refresh", {
      body: {},
      headers: { cookie: `kinova_refresh=${cookie}`, origin: "https://core-api.test" },
    });
    expect(refreshed.status).toBe(200);
    const rotated = cookieValue(refreshed.headers);
    expect(rotated).toMatch(/^kvr_/);
    expect(rotated).not.toBe(cookie);
    expect(refreshed.body.data.session.accessToken).toMatch(/^kva_/);

    const replay = await app.request("POST", "/api/v1/auth/refresh", {
      body: {},
      headers: { cookie: `kinova_refresh=${cookie}`, origin: "https://core-api.test" },
    });
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe("invalid_refresh_token");
  });

  it("requires a trusted Origin for cookie-based refresh and logout", async () => {
    app = createTestApp();
    await app.bootstrap();
    const login = await app.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    const cookie = cookieValue(login.headers) as string;

    const noOrigin = await app.request("POST", "/api/v1/auth/refresh", {
      body: {},
      headers: { cookie: `kinova_refresh=${cookie}` },
    });
    expect(noOrigin.status).toBe(403);
    expect(noOrigin.body.error.code).toBe("origin_required");

    const evil = await app.request("POST", "/api/v1/auth/refresh", {
      body: {},
      headers: { cookie: `kinova_refresh=${cookie}`, origin: "https://evil.test" },
    });
    expect(evil.status).toBe(403);
    expect(evil.body.error.code).toBe("origin_not_allowed");

    const allowed = await app.request("POST", "/api/v1/auth/refresh", {
      body: {},
      headers: { cookie: `kinova_refresh=${cookie}`, origin: "https://admin.test" },
    });
    expect(allowed.status).toBe(200);
  });

  it("revokes the cookie session on logout and clears the cookie", async () => {
    app = createTestApp();
    await app.bootstrap();
    const login = await app.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    const cookie = cookieValue(login.headers) as string;

    const logout = await app.request("POST", "/api/v1/auth/logout", {
      headers: { cookie: `kinova_refresh=${cookie}`, origin: "https://core-api.test" },
    });
    expect(logout.status).toBe(200);
    expect(logout.body.data.revoked).toBe(true);
    expect(logout.headers.get("set-cookie")).toContain("Max-Age=0");

    const refresh = await app.request("POST", "/api/v1/auth/refresh", {
      body: {},
      headers: { cookie: `kinova_refresh=${cookie}`, origin: "https://core-api.test" },
    });
    expect(refresh.status).toBe(401);
  });

  it("advertises credentialed CORS for allowlisted origins only", async () => {
    app = createTestApp();
    const allowed = await app.request("OPTIONS", "/api/v1/auth/refresh", {
      headers: { origin: "https://admin.test" },
    });
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get("access-control-allow-origin")).toBe("https://admin.test");
    expect(allowed.headers.get("access-control-allow-credentials")).toBe("true");

    const denied = await app.request("OPTIONS", "/api/v1/auth/refresh", {
      headers: { origin: "https://evil.test" },
    });
    expect(denied.status).toBe(403);
  });
});