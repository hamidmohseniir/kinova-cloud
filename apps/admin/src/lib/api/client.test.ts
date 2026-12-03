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

  it("sends the bearer token, device header, and idempotency key", async () => {
    const fetchMock = vi.fn(async () => success({ ok: true }));
    const store = new MemoryTokenStore();
    store.set({ accessToken: "kva_access", refreshToken: "kvr_refresh", deviceId: "dev-1" });
    const { api } = client(fetchMock as unknown as typeof fetch, store);
    await api.request("/api/v1/conversations", {
      method: "POST",
      body: { kind: "group" },
      idempotencyKey: "idem-key-000001",
    });
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    const headers = new Headers(init.headers);
    expect(headers.get("authorization")).toBe("Bearer kva_access");
    expect(headers.get("x-kinova-device")).toBe("dev-1");
    expect(headers.get("idempotency-key")).toBe("idem-key-000001");
    expect(init.body).toBe(JSON.stringify({ kind: "group" }));
  });

  it("refreshes once on 401 and retries the original request", async () => {
    const store = new MemoryTokenStore();
    store.set({ accessToken: "kva_old", refreshToken: "kvr_old" });
    let calls = 0;
    const fetchMock = vi.fn(async (url: string) => {
      calls += 1;
      if (url.endsWith("/api/v1/auth/refresh")) {
        return success({ session: { accessToken: "kva_new", refreshToken: "kvr_new" } });
      }
      return calls === 1 ? failure(401, "session_revoked") : success({ items: [] });
    });
    const { api } = client(fetchMock as unknown as typeof fetch, store);
    const result = await api.request<{ items: unknown[] }>("/api/v1/members");
    expect(result.items).toEqual([]);
    expect(store.get()).toEqual({ accessToken: "kva_new", refreshToken: "kvr_new", deviceId: undefined });
  });

  it("clears the session when refresh fails", async () => {
    const store = new MemoryTokenStore();
    store.set({ accessToken: "kva_old", refreshToken: "kvr_old" });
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

  it("stores the rotated tokens after login", async () => {
    const fetchMock = vi.fn(async () =>
      success({
        session: { accessToken: "kva_login", refreshToken: "kvr_login" },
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
    expect(store.get()?.accessToken).toBe("kva_login");
  });

  it("rejects responses that do not follow the envelope contract", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ arbitrary: true }));
    const { api } = client(fetchMock as unknown as typeof fetch);
    await expect(api.request("/api/v1/members")).rejects.toMatchObject({
      code: "invalid_envelope",
    });
  });
});