import { describe, expect, it, vi } from "vitest";
import { KinovaApiClient } from "./client";
import { KinovaAdminApi } from "./endpoints";

interface RecordedCall {
  url: string;
  method: string;
  headers: Headers;
  body: unknown;
}

interface FakeResult {
  data: unknown;
  meta?: Record<string, unknown>;
}

type Responder = (url: string, method: string) => FakeResult;

function makeApi(responder?: Responder) {
  const calls: RecordedCall[] = [];
  const fetchImpl = vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    const headers = new Headers(init.headers as HeadersInit | undefined);
    const body = typeof init.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
    calls.push({ url, method, headers, body });
    if (url.endsWith("/api/v1/audit/export")) {
      return new Response("id,action\n1,member.create\n", {
        status: 200,
        headers: { "content-type": "text/csv; charset=utf-8" },
      });
    }
    const result: FakeResult = responder?.(url, method) ?? {
      data: { items: [] },
      meta: { page: 1, pageSize: 100, total: 0 },
    };
    const envelope =
      result.meta === undefined
        ? { success: true, data: result.data }
        : { success: true, data: result.data, meta: result.meta };
    return new Response(JSON.stringify(envelope), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  const api = new KinovaAdminApi(
    new KinovaApiClient({ baseUrl: "https://api.kinova.test", fetchImpl: fetchImpl as unknown as typeof fetch }),
  );
  return { api, calls };
}

function lastCall(calls: RecordedCall[]): RecordedCall {
  const call = calls[calls.length - 1];
  if (!call) throw new Error("no request recorded");
  return call;
}

const BASE = "https://api.kinova.test";

describe("KinovaAdminApi endpoint contract", () => {
  it("maps dashboard/monitoring reads to their documented routes", async () => {
    const { api, calls } = makeApi((url) => {
      if (url.endsWith("/api/v1/monitoring/summary")) {
        return { data: { generatedAt: "2026-01-01T00:00:00Z", database: { status: "ok" } } };
      }
      if (url.endsWith("/api/v1/monitoring/alerts")) {
        return { data: { generatedAt: "2026-01-01T00:00:00Z", alerts: [] } };
      }
      return { data: { items: [] }, meta: { page: 1, pageSize: 100, total: 0 } };
    });

    await api.monitoringSummary();
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/monitoring/summary`);

    await api.alerts();
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/monitoring/alerts`);

    await api.systemEvents();
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/monitoring/events?pageSize=100`);

    await api.apiErrors();
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/monitoring/errors?pageSize=100`);

    await api.accessLogs();
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/monitoring/access-logs?pageSize=100`);

    await api.storageOverview();
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/storage/overview`);
  });

  it("carries pagination meta through admin list methods", async () => {
    const { api } = makeApi(() => ({
      data: { items: [{ id: "m1" }, { id: "m2" }] },
      meta: { page: 2, pageSize: 50, total: 120 },
    }));
    const members = await api.listMembers(50);
    expect(members.items).toHaveLength(2);
    expect(members.meta).toEqual({ page: 2, pageSize: 50, total: 120 });
  });

  it("maps member lifecycle to POST/PATCH with validated bodies", async () => {
    const { api, calls } = makeApi((url) => {
      if (url.endsWith("/api/v1/members") || url.includes("/api/v1/members/")) {
        return { data: { id: "m1", name: "Sara", role: "member", status: "active" } };
      }
      return { data: { items: [] }, meta: { page: 1, pageSize: 100, total: 0 } };
    });

    await api.createMember({ name: "Sara", email: "sara@example.test", role: "member" });
    expect(lastCall(calls).method).toBe("POST");
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/members`);
    expect(lastCall(calls).body).toEqual({ name: "Sara", email: "sara@example.test", role: "member" });

    await api.updateMember("m1", { status: "suspended" });
    expect(lastCall(calls).method).toBe("PATCH");
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/members/m1`);
    expect(lastCall(calls).body).toEqual({ status: "suspended" });
  });

  it("maps invitations, devices, and device revocation with reauth", async () => {
    const { api, calls } = makeApi((url) => {
      if (url.endsWith("/api/v1/invitations")) {
        return { data: { invitation: { id: "inv1", code: "K-123", expiresAt: "2026-01-02T00:00:00Z" } } };
      }
      if (url.includes("/revoke")) return { data: { revoked: true } };
      return { data: { items: [] }, meta: { page: 1, pageSize: 100, total: 0 } };
    });

    await api.createInvitation({ expiresInHours: 24, maxUses: 2, note: "Kitchen tablet" });
    expect(lastCall(calls).method).toBe("POST");
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/invitations`);
    expect(lastCall(calls).body).toEqual({ expiresInHours: 24, maxUses: 2, note: "Kitchen tablet" });

    await api.revokeInvitation("inv1");
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/invitations/inv1/revoke`);

    await api.revokeDevice("dev1", "Lost phone", { reauthToken: "kra_live" });
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/devices/dev1/revoke`);
    expect(lastCall(calls).body).toEqual({ reason: "Lost phone" });
    expect(lastCall(calls).headers.get("x-kinova-reauth")).toBe("kra_live");
  });

  it("reads conversations and messages through scoped routes", async () => {
    const { api, calls } = makeApi((url) => {
      if (url.includes("/messages")) return { data: { items: [] } };
      if (url.includes("/api/v1/conversations/")) return { data: { id: "c1" } };
      return { data: { items: [] }, meta: { page: 1, pageSize: 100, total: 0 } };
    });

    await api.conversations();
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/conversations?pageSize=100`);

    await api.conversation("c1");
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/conversations/c1`);

    await api.messages("c1", 20);
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/conversations/c1/messages?limit=20`);
  });

  it("maps attachment and provider operations to explicit actions", async () => {
    const { api, calls } = makeApi();

    await api.archiveAttachment("a1");
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/attachments/a1/archive`);
    expect(lastCall(calls).method).toBe("POST");

    await api.restoreAttachment("a1");
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/attachments/a1/restore`);

    await api.deleteAttachment("a1");
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/attachments/a1`);
    expect(lastCall(calls).method).toBe("DELETE");

    await api.cleanupOrphans();
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/attachments/cleanup`);

    await api.testProvider("p1");
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/storage/providers/p1/test`);

    await api.connectProvider("p1");
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/storage/providers/p1/connect`);

    await api.disconnectProvider("p1");
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/storage/providers/p1/disconnect`);

    await api.setDefaultProvider("p1");
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/storage/providers/p1/default`);
  });

  it("maps settings and encryption changes, attaching reauth to sensitive changes", async () => {
    const { api, calls } = makeApi((url) => {
      if (url.endsWith("/api/v1/settings")) return { data: { items: [] } };
      if (url.includes("/encryption-mode")) return { data: { mode: "e2ee", changed: true } };
      return { data: { items: [] }, meta: { page: 1, pageSize: 100, total: 0 } };
    });

    await api.updateSettings({ "security.failedLoginLimit": 6 });
    expect(lastCall(calls).method).toBe("PATCH");
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/settings`);
    expect(lastCall(calls).body).toEqual({ settings: { "security.failedLoginLimit": 6 } });

    await api.changeEncryptionMode("e2ee", "Family decision", { reauthToken: "kra_live" });
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/settings/encryption-mode`);
    expect(lastCall(calls).body).toEqual({ mode: "e2ee", reason: "Family decision" });
    expect(lastCall(calls).headers.get("x-kinova-reauth")).toBe("kra_live");
  });

  it("sends the restore confirmation contract for settings-only restores", async () => {
    const { api, calls } = makeApi((url) => {
      if (url.includes("/restore")) {
        return { data: { restored: true, appliedSettings: {}, scope: ["settings"] } };
      }
      return { data: { items: [] } };
    });

    await api.restoreBackup("b1", "Rollback bad setting", { reauthToken: "kra_live" });
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/backups/b1/restore`);
    expect(lastCall(calls).body).toEqual({
      reason: "Rollback bad setting",
      confirmation: "RESTORE",
      scope: ["settings"],
    });
    expect(lastCall(calls).headers.get("x-kinova-reauth")).toBe("kra_live");
  });

  it("maps audit reads, verification, and raw CSV export", async () => {
    const { api, calls } = makeApi((url) => {
      if (url.endsWith("/audit/verify")) return { data: { ok: true, checked: 10 } };
      return { data: { items: [] }, meta: { page: 1, pageSize: 100, total: 0 } };
    });

    await api.audit();
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/audit?pageSize=100`);

    await api.verifyAudit();
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/audit/verify`);

    const csv = await api.exportAuditCsv();
    expect(csv.status).toBe(200);
    expect(csv.contentType).toContain("text/csv");
    expect(csv.body).toContain("member.create");
  });

  it("maps identity, sessions, and administrator key reads", async () => {
    const { api, calls } = makeApi((url) => {
      if (url.endsWith("/api/v1/auth/me")) return { data: { user: { id: "u1" }, session: { id: "s1" } } };
      if (url.endsWith("/api/v1/admin/me")) return { data: { id: "adm1" } };
      return { data: { items: [] }, meta: { page: 1, pageSize: 50, total: 0 } };
    });

    await api.me();
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/auth/me`);

    await api.sessions();
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/auth/sessions`);

    await api.revokeSession("s1");
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/auth/sessions/s1`);
    expect(lastCall(calls).method).toBe("DELETE");

    await api.loginHistory();
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/auth/login-history?pageSize=50`);

    await api.adminProfile();
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/admin/me`);

    await api.adminKeys();
    expect(lastCall(calls).url).toBe(`${BASE}/api/v1/admin/keys`);
  });
});
