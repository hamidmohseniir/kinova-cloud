import { afterEach, describe, expect, it } from "vitest";
import { sha256Hex } from "./http.js";
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  BOOTSTRAP_TOKEN,
  createTestApp,
  setupAdmin,
  type TestApp,
} from "../testing/harness.js";

let app: TestApp | null = null;

afterEach(() => {
  app?.close();
  app = null;
});

describe("setup bootstrap", () => {
  it("reports setup status and completes bootstrap exactly once", async () => {
    app = createTestApp();
    const before = await app.request("GET", "/api/v1/setup/status");
    expect(before.status).toBe(200);
    expect(before.body.data).toMatchObject({ setupCompleted: false, bootstrapConfigured: false });

    const first = await app.bootstrap();
    expect(first.status).toBe(201);
    expect(first.body.success).toBe(true);
    expect(first.body.data.member.role).toBe("owner");
    expect(first.body.data.session.accessToken).toMatch(/^kva_/);
    expect(first.body.data.session.refreshToken).toMatch(/^kvr_/);
    expect(first.body.data.session).not.toHaveProperty("accessTokenHash");

    const again = await app.bootstrap();
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("setup_completed");

    const after = await app.request("GET", "/api/v1/setup/status");
    expect(after.body.data.setupCompleted).toBe(true);
  });

  it("rejects an invalid bootstrap token without creating a user", async () => {
    app = createTestApp();
    app.env.KINOVA_BOOTSTRAP_TOKEN_HASH = await sha256Hex(BOOTSTRAP_TOKEN);
    const response = await app.request("POST", "/api/v1/setup/bootstrap", {
      body: {
        token: "wrong-token-value-0000000",
        name: "Intruder",
        email: "intruder@example.test",
        password: ADMIN_PASSWORD,
      },
    });
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("bootstrap_invalid");
    const status = await app.request("GET", "/api/v1/setup/status");
    expect(status.body.data.setupCompleted).toBe(false);
  });

  it("rejects an expired bootstrap token", async () => {
    app = createTestApp({ KINOVA_BOOTSTRAP_EXPIRES_AT: "2020-01-01T00:00:00.000Z" });
    const response = await app.bootstrap();
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("bootstrap_expired");
  });
});

describe("authentication", () => {
  it("signs in, returns identity, and rejects a wrong password", async () => {
    app = createTestApp();
    await app.bootstrap();

    const wrong = await app.login(ADMIN_EMAIL, "not-the-password");
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe("invalid_credentials");

    const ok = await app.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    expect(ok.status).toBe(200);
    const token = ok.body.data.session.accessToken as string;

    const me = await app.request("GET", "/api/v1/auth/me", { token });
    expect(me.status).toBe(200);
    expect(me.body.data.user.email).toBe(ADMIN_EMAIL);
    expect(me.body.data.admin.status).toBe("active");
    expect(me.body.data.member.role).toBe("owner");

    const history = await app.request("GET", "/api/v1/auth/login-history", { token });
    expect(history.status).toBe(200);
    expect(history.body.data.items.some((row: any) => row.result === "failed")).toBe(true);
    expect(history.body.data.items.some((row: any) => row.result === "success")).toBe(true);
  });

  it("rate limits repeated failed logins per account", async () => {
    app = createTestApp();
    await app.bootstrap();
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const response = await app.login(ADMIN_EMAIL, `wrong-password-${attempt}`);
      expect(response.status).toBe(401);
    }
    const blocked = await app.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("rate_limited");
  });

  it("rotates refresh tokens and invalidates the previous access token", async () => {
    app = createTestApp();
    const boot = await app.bootstrap();
    const firstAccess = boot.body.data.session.accessToken as string;
    const firstRefresh = boot.body.data.session.refreshToken as string;

    const refreshed = await app.request("POST", "/api/v1/auth/refresh", {
      body: { refreshToken: firstRefresh },
    });
    expect(refreshed.status).toBe(200);
    const secondAccess = refreshed.body.data.session.accessToken as string;
    const secondRefresh = refreshed.body.data.session.refreshToken as string;
    expect(secondAccess).not.toBe(firstAccess);
    expect(secondRefresh).not.toBe(firstRefresh);

    const staleAccess = await app.request("GET", "/api/v1/auth/me", { token: firstAccess });
    expect(staleAccess.status).toBe(401);

    const staleRefresh = await app.request("POST", "/api/v1/auth/refresh", {
      body: { refreshToken: firstRefresh },
    });
    expect(staleRefresh.status).toBe(401);
    expect(staleRefresh.body.error.code).toBe("invalid_refresh_token");

    const replayRefresh = await app.request("POST", "/api/v1/auth/refresh", {
      body: { refreshToken: secondRefresh },
    });
    expect(replayRefresh.status).toBe(200);
  });

  it("revokes only the current session on logout", async () => {
    app = createTestApp();
    await app.bootstrap();
    const second = await app.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    const firstToken = (await app.login(ADMIN_EMAIL, ADMIN_PASSWORD)).body.data.session.accessToken as string;
    const secondToken = second.body.data.session.accessToken as string;

    const logout = await app.request("POST", "/api/v1/auth/logout", { token: secondToken });
    expect(logout.status).toBe(200);
    const revoked = await app.request("GET", "/api/v1/auth/me", { token: secondToken });
    expect(revoked.status).toBe(401);
    expect(revoked.body.error.code).toBe("session_revoked");
    const stillValid = await app.request("GET", "/api/v1/auth/me", { token: firstToken });
    expect(stillValid.status).toBe(200);
  });

  it("logs out all sessions at once", async () => {
    app = createTestApp();
    await app.bootstrap();
    const second = await app.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    const secondToken = second.body.data.session.accessToken as string;

    const all = await app.request("POST", "/api/v1/auth/logout-all", { token: secondToken });
    expect(all.status).toBe(200);
    const firstLogin = await app.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    const token = firstLogin.body.data.session.accessToken as string;
    const me = await app.request("GET", "/api/v1/auth/me", { token });
    expect(me.status).toBe(200);
    const old = await app.request("GET", "/api/v1/auth/me", { token: secondToken });
    expect(old.status).toBe(401);
  });

  it("issues single-use re-authentication tokens bound to the session", async () => {
    app = createTestApp();
    const admin = await setupAdmin(app);

    const wrong = await app.request("POST", "/api/v1/auth/reauth", {
      token: admin.token,
      body: { password: "nope" },
    });
    expect(wrong.status).toBe(401);

    const reauthToken = await app.reauth(admin.token, ADMIN_PASSWORD);
    expect(reauthToken).toMatch(/^kar_/);

    const first = await app.request("POST", `/api/v1/devices/${admin.deviceId}/revoke`, {
      token: admin.token,
      reauth: reauthToken,
      body: { reason: "lost device" },
    });
    expect(first.status).toBe(200);

    const reused = await app.request("POST", `/api/v1/devices/${admin.deviceId}/revoke`, {
      token: admin.token,
      reauth: reauthToken,
      body: { reason: "lost device again" },
    });
    expect(reused.status).toBe(403);
    expect(reused.body.error.code).toBe("reauth_used");
  });

  it("protects routes with authentication and validates method handling", async () => {
    app = createTestApp();
    const unauthorized = await app.request("GET", "/api/v1/members");
    expect(unauthorized.status).toBe(401);
    expect(unauthorized.body).toMatchObject({ success: false });
    expect(unauthorized.body.error.code).toBe("unauthorized");

    const wrongMethod = await app.request("DELETE", "/api/v1/auth/login");
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get("allow")).toContain("POST");

    const missing = await app.request("GET", "/api/v1/does-not-exist");
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe("not_found");
  });

  it("answers CORS preflight only for allowlisted origins", async () => {
    app = createTestApp();
    const allowed = await app.request("OPTIONS", "/api/v1/auth/login", {
      headers: {
        origin: "https://admin.test",
        "access-control-request-method": "POST",
      },
    });
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get("access-control-allow-origin")).toBe("https://admin.test");

    const denied = await app.request("OPTIONS", "/api/v1/auth/login", {
      headers: {
        origin: "https://evil.test",
        "access-control-request-method": "POST",
      },
    });
    expect(denied.headers.get("access-control-allow-origin")).toBeNull();
  });
});
