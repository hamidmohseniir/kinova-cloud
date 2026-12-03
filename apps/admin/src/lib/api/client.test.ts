import { describe, expect, it, vi } from "vitest";
import { ApiError, KinovaApiClient, MemoryTokenStore } from "./client";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function success(data: unknown, meta?: Record<string, unknown>): Response {
  return jsonResponse(meta === undefined ? { success: true, data } : { success: true, data, meta });
}

function failure(status: number, code: string, message = "failed"): Response {
  return jsonResponse({ success: false, error: { code, message } }, status);
}

function client(fetchImpl: typeof fetch, store = new MemoryTokenStore()) {
  return {
    api: new KinovaApiClient({ baseUrl: "https://api.kinova.test/", fetchImpl, store }),
    store,
  };
}

function initOf(fetchMock: ReturnType<typeof vi.fn>): RequestInit {
  return (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
}

describe("KinovaApiClient", () => {
  it("unwraps the success envelope and keeps pagination meta", async () => {
    const fetchMock = vi.fn(async () =>
      success({ items: [{ id: "m1" }] }, { page: 1, pageSize: 50, total: 1 }),
    );
    const { api } = client(fetchMock as unknown as typeof fetch);
    const result = await api.requestWithMeta<{ items: { id: string }[] }>("/api/v1/members");
    expect(result.data.items[0]!.id).toBe("m1");
    expect(result.meta).toEqual({ page: 1, pageSize: 50, total: 1 });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.kinova.test/api/v1/members",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("maps error envelopes to ApiError with code and status", async () => {
    const fetchMock = vi.fn(async () => failure(403, "forbidden", "Administrators only."));
    const { api } = client(fetchMock as unknown as typeof fetch);
    await expect(api.request("/api/v1/members")).rejects.toMatchObject({
      name: "ApiError",
      status: 403,
      code: "forbidden",
      message: "Administrators only.",
    });
  });

  it("reports network failures without leaking internals", async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    const { api } = client(fetchMock as unknown as typeof fetch);
    const error = await api.request("/api/v1/members").catch((value: unknown) => value);
    expect(error).toBeInstanceOf(ApiError);
    const apiError = error as ApiError;
    expect(apiError.status).toBe(0);
    expect(apiError.code).toBe("network_error");
  });

  it("always sends browser credentials for cookie-based sessions", async () => {
    const fetchMock = vi.fn(async () => success({ ok: true }));
    const { api } = client(fetchMock as unknown as typeof fetch);
    await api.request("/api/v1/members");
    expect(initOf(fetchMock)).toMatchObject({ credentials: "include" });
  });

  it("sends the bearer token, device header, and idempotency key", async () => {
    const fetchMock = vi.fn(async () => success({ ok: true }));
    const store = new MemoryTokenStore();
    store.set({ accessToken: "kva_access", deviceId: "dev-1" });
    const { api } = client(fetchMock as unknown as typeof fetch, store);
    await api.request("/api/v1/conversations", {
      method: "POST",
      body: { kind: "group" },
      idempotencyKey: "idem-key-000001",
    });
    const init = initOf(fetchMock);
    const headers = new Headers(init.headers);
    expect(headers.get("authorization")).toBe("Bearer kva_access");
    expect(headers.get("x-kinova-device")).toBe("dev-1");
    expect(headers.get("idempotency-key")).toBe("idem-key-000001");
    expect(init.body).toBe(JSON.stringify({ kind: "group" }));
  });

  it("refreshes through the cookie once on 401 and retries the original request", async () => {
    const store = new MemoryTokenStore();
    store.set({ accessToken: "kva_old" });
    let calls = 0;
    const fetchMock = vi.fn(async (url: string) => {
      calls += 1;
      if (url.endsWith("/api/v1/auth/refresh")) {
        return success({ session: { accessToken: "kva_new" } });
      }
      return calls === 1 ? failure(401, "session_revoked") : success({ items: [] });
    });
    const { api } = client(fetchMock as unknown as typeof fetch, store);
    const result = await api.request<{ items: unknown[] }>("/api/v1/members");
    expect(result.items).toEqual([]);
    expect(store.get()).toEqual({ accessToken: "kva_new", deviceId: undefined });

    const refreshCall = fetchMock.mock.calls.find(([url]) =>
      String(url).endsWith("/api/v1/auth/refresh"),
    ) as unknown as [string, RequestInit];
    expect(JSON.parse(String(refreshCall[1].body))).toEqual({});
  });

  it("restores a browser session from the refresh cookie", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/api/v1/auth/refresh")) return success({ session: { accessToken: "kva_restored" } });
      return success({
        user: { id: "u1", email: "owner@example.test", displayName: "Owner" },
        member: null,
        admin: { id: "a1", status: "active", createdAt: "2026-01-01", lastLoginAt: null },
        session: { id: "s1", deviceLabel: "Browser", createdAt: "2026-01-01", lastActiveAt: "2026-01-01" },
      });
    });
    const { api, store } = client(fetchMock as unknown as typeof fetch);
    const me = await api.restore();
    expect(me?.admin?.id).toBe("a1");
    expect(store.get()?.accessToken).toBe("kva_restored");
  });

  it("returns null from restore when the cookie session is gone", async () => {
    const fetchMock = vi.fn(async () => failure(401, "session_revoked"));
    const { api, store } = client(fetchMock as unknown as typeof fetch);
    expect(await api.restore()).toBeNull();
    expect(store.get()).toBeNull();
  });

  it("clears the session when refresh fails", async () => {
    const store = new MemoryTokenStore();
    store.set({ accessToken: "kva_old" });
    const cleared = vi.fn();
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/api/v1/auth/refresh")) {
        return failure(401, "session_revoked", "Refresh token was revoked.");
      }
      return failure(401, "session_revoked");
    });
    const api = new KinovaApiClient({
      baseUrl: "https://api.kinova.test",
      fetchImpl: fetchMock as unknown as typeof fetch,
      store,
      onSessionCleared: cleared,
    });
    await expect(api.request("/api/v1/members")).rejects.toMatchObject({ status: 401 });
    expect(cleared).toHaveBeenCalledTimes(1);
    expect(store.get()).toBeNull();
  });

  it("stores only the access token after login", async () => {
    const fetchMock = vi.fn(async () =>
      success({
        session: { accessToken: "kva_login", refreshToken: "kvr_should_not_be_stored" },
        user: { id: "u1", email: "owner@example.test", displayName: "Owner" },
      }),
    );
    const { api, store } = client(fetchMock as unknown as typeof fetch);
    const result = await api.login({
      email: "owner@example.test",
      password: "secret-password",
      deviceLabel: "Browser",
    });
    expect(result.user.displayName).toBe("Owner");
    expect(store.get()).toEqual({ accessToken: "kva_login" });
    expect(JSON.stringify(store.get())).not.toContain("kvr_");
  });

  it("attaches a reauthentication token to sensitive requests", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/api/v1/auth/reauth")) {
        return success({ token: "kra_reauth", expiresAt: "2026-01-01T00:05:00Z" });
      }
      return success({ revoked: true, deviceId: "d1", revokedSessions: true });
    });
    const { api } = client(fetchMock as unknown as typeof fetch);
    await api.reauth("secret-password");
    await api.request("/api/v1/devices/d1/revoke", {
      method: "POST",
      body: { reason: "Lost phone" },
    });
    const revokeCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/revoke")) as unknown as [
      string,
      RequestInit,
    ];
    expect(new Headers(revokeCall[1].headers).get("x-kinova-reauth")).toBe("kra_reauth");
  });

  it("rejects responses that do not follow the envelope contract", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ arbitrary: true }));
    const { api } = client(fetchMock as unknown as typeof fetch);
    await expect(api.request("/api/v1/members")).rejects.toMatchObject({
      code: "invalid_envelope",
    });
  });
});
