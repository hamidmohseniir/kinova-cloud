import { afterEach, describe, expect, it } from "vitest";
import {
  ADMIN_PASSWORD,
  MEMBER_PASSWORD,
  createTestApp,
  onboardMember,
  setupAdmin,
  type TestApp,
} from "../testing/harness.js";

let app: TestApp | null = null;

afterEach(() => {
  app?.close();
  app = null;
});

describe("members and invitations", () => {
  it("creates an invited member with a single-use invitation", async () => {
    app = createTestApp();
    const admin = await setupAdmin(app);

    const created = await app.request("POST", "/api/v1/members", {
      token: admin.token,
      body: { name: "Sara", email: "sara@example.test", role: "member" },
    });
    expect(created.status).toBe(201);
    expect(created.body.data.member).toMatchObject({ status: "invited", role: "member" });
    expect(created.body.data.invitation.maxUses).toBe(1);
    const token = created.body.data.invitation.token as string;

    const duplicate = await app.request("POST", "/api/v1/members", {
      token: admin.token,
      body: { name: "Sara Again", email: "sara@example.test" },
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe("email_taken");

    const onboarded = await onboardMember(app, admin, "other@example.test");
    expect(onboarded.memberId).toBeTruthy();

    const list = await app.request("GET", "/api/v1/members", { token: admin.token });
    expect(list.status).toBe(200);
    const sara = list.body.data.items.find((row: any) => row.email === "sara@example.test");
    expect(sara).toBeTruthy();
    expect(list.body.data.items.find((row: any) => row.email === "other@example.test").status).toBe(
      "active",
    );

    const revalidate = await app.request("GET", `/api/v1/invitations/validate/${token}`);
    expect(revalidate.body.data).toMatchObject({ valid: true, requiresProfile: false });
  });

  it("redeems an invitation atomically and rejects reuse", async () => {
    app = createTestApp();
    const admin = await setupAdmin(app);
    const created = await app.request("POST", "/api/v1/members", {
      token: admin.token,
      body: { name: "Reza", email: "reza@example.test" },
    });
    const token = created.body.data.invitation.token as string;
    const body = {
      password: MEMBER_PASSWORD,
      device: {
        name: "Reza phone",
        os: "Android",
        publicKey: "reza-device-public-key-0000000000001",
        alg: "p256",
      },
    };

    const first = await app.request("POST", `/api/v1/invitations/redeem/${token}`, { body });
    expect(first.status).toBe(201);

    const second = await app.request("POST", `/api/v1/invitations/redeem/${token}`, { body });
    expect(second.status).toBe(410);
    expect(second.body.error.code).toBe("invite_exhausted");

    const devices = await app.request("GET", `/api/v1/members/${created.body.data.member.id}/devices`, {
      token: admin.token,
    });
    expect(devices.body.data.items).toHaveLength(1);
  });

  it("supports generic invitations with expiry limits and revocation", async () => {
    app = createTestApp();
    const admin = await setupAdmin(app);

    const created = await app.request("POST", "/api/v1/invitations", {
      token: admin.token,
      body: { note: "Trusted cousin", maxUses: 2, expiresInHours: 1 },
    });
    expect(created.status).toBe(201);
    expect(created.body.data.invitation.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const code = created.body.data.invitation.code as string;

    const byCode = await app.request("GET", `/api/v1/invitations/validate/${code}`);
    expect(byCode.body.data).toMatchObject({ valid: true, requiresProfile: true, remainingUses: 2 });

    const redeem = (email: string) =>
      app!.request("POST", `/api/v1/invitations/redeem/${created.body.data.invitation.token}`, {
        body: {
          name: `Guest ${email}`,
          email,
          password: MEMBER_PASSWORD,
          device: {
            name: "Guest phone",
            os: "Android",
            publicKey: "guest-device-public-key-000000000001",
            alg: "x25519",
          },
        },
      });
    const first = await redeem("guest1@example.test");
    expect(first.status).toBe(201);
    const afterFirst = await app.request("GET", `/api/v1/invitations/validate/${code}`);
    expect(afterFirst.body.data.remainingUses).toBe(1);

    const revoke = await app.request("POST", `/api/v1/invitations/${created.body.data.invitation.id}/revoke`, {
      token: admin.token,
    });
    expect(revoke.status).toBe(200);
    const afterRevoke = await app.request("GET", `/api/v1/invitations/validate/${code}`);
    expect(afterRevoke.body.data).toMatchObject({ valid: false, reason: "cancelled" });
    const blocked = await redeem("guest2@example.test");
    expect(blocked.status).toBe(410);
    expect(blocked.body.error.code).toBe("invite_cancelled");
  });

  it("enforces admin-only endpoints and withholds member notes", async () => {
    app = createTestApp();
    const admin = await setupAdmin(app);
    const member = await onboardMember(app, admin);

    const createMember = await app.request("POST", "/api/v1/members", {
      token: member.token,
      body: { name: "Sneaky", email: "sneaky@example.test" },
    });
    expect(createMember.status).toBe(403);

    const keys = await app.request("GET", "/api/v1/admin/keys", { token: member.token });
    expect(keys.status).toBe(403);

    const group = await app.request("POST", "/api/v1/conversations", {
      token: member.token,
      body: { kind: "group", title: "No permission", memberIds: [admin.memberId] },
    });
    expect(group.status).toBe(403);

    await app.request("PATCH", `/api/v1/members/${member.memberId}`, {
      token: admin.token,
      body: { note: "Private note" },
    });
    const memberList = await app.request("GET", "/api/v1/members", { token: member.token });
    expect(memberList.status).toBe(200);
    expect(memberList.body.data.items.every((row: any) => !("note" in row))).toBe(true);
  });

  it("protects the last owner from being demoted", async () => {
    app = createTestApp();
    const admin = await setupAdmin(app);
    const response = await app.request("PATCH", `/api/v1/members/${admin.memberId}`, {
      token: admin.token,
      body: { role: "member" },
    });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("last_owner");
  });
});

describe("devices", () => {
  it("registers devices for authenticated members and enforces device limits", async () => {
    app = createTestApp();
    const admin = await setupAdmin(app);
    for (let index = 1; index < 5; index += 1) {
      const response = await app.request("POST", "/api/v1/devices/register", {
        token: admin.token,
        body: {
          device: {
            name: `Extra device ${index}`,
            os: "Android",
            publicKey: `extra-device-public-key-00000000000${index}`,
            alg: "x25519",
          },
        },
      });
      expect(response.status).toBe(201);
    }
    const overLimit = await app.request("POST", "/api/v1/devices/register", {
      token: admin.token,
      body: {
        device: {
          name: "One too many",
          os: "Android",
          publicKey: "extra-device-public-key-000000000099",
          alg: "x25519",
        },
      },
    });
    expect(overLimit.status).toBe(409);
    expect(overLimit.body.error.code).toBe("device_limit");
  });

  it("prevents members from seeing other members' devices", async () => {
    app = createTestApp();
    const admin = await setupAdmin(app);
    const member = await onboardMember(app, admin);

    const own = await app.request("GET", "/api/v1/devices", { token: member.token });
    expect(own.status).toBe(200);
    expect(own.body.data.items).toHaveLength(1);
    expect(own.body.data.items[0].id).toBe(member.deviceId);

    const foreign = await app.request("GET", `/api/v1/devices/${admin.deviceId}`, {
      token: member.token,
    });
    expect(foreign.status).toBe(404);

    const foreignList = await app.request("GET", `/api/v1/members/${admin.memberId}/devices`, {
      token: member.token,
    });
    expect(foreignList.status).toBe(403);

    const adminView = await app.request("GET", "/api/v1/devices", { token: admin.token });
    expect(adminView.body.data.items).toHaveLength(2);
  });

  it("revokes a device immediately: sessions die and the device header is rejected", async () => {
    app = createTestApp();
    const admin = await setupAdmin(app);
    const member = await onboardMember(app, admin);

    const before = await app.request("GET", "/api/v1/devices", {
      token: member.token,
      deviceId: member.deviceId,
    });
    expect(before.status).toBe(200);

    const reauthToken = await app.reauth(admin.token, ADMIN_PASSWORD);
    const revoke = await app.request("POST", `/api/v1/devices/${member.deviceId}/revoke`, {
      token: admin.token,
      reauth: reauthToken,
      body: { reason: "Device lost during travel" },
    });
    expect(revoke.status).toBe(200);
    expect(revoke.body.data.revokedSessions).toBe(true);

    const after = await app.request("GET", "/api/v1/auth/me", { token: member.token });
    expect(after.status).toBe(401);
    expect(after.body.error.code).toBe("session_revoked");

    const login = await app.login(member.email, MEMBER_PASSWORD);
    expect(login.status).toBe(200);
    const freshToken = login.body.data.session.accessToken as string;
    const revokedHeader = await app.request("POST", "/api/v1/attachments/upload-authorize", {
      token: freshToken,
      deviceId: member.deviceId,
      body: {},
    });
    expect(revokedHeader.status).toBe(403);
    expect(revokedHeader.body.error.code).toBe("device_revoked");
  });

  it("suspending a member revokes sessions, devices, and family actions", async () => {
    app = createTestApp();
    const admin = await setupAdmin(app);
    const member = await onboardMember(app, admin);

    const suspend = await app.request("PATCH", `/api/v1/members/${member.memberId}`, {
      token: admin.token,
      body: { status: "suspended" },
    });
    expect(suspend.status).toBe(200);

    const oldSession = await app.request("GET", "/api/v1/auth/me", { token: member.token });
    expect(oldSession.status).toBe(401);

    const login = await app.login(member.email, MEMBER_PASSWORD);
    expect(login.status).toBe(200);
    const token = login.body.data.session.accessToken as string;
    const family = await app.request("GET", "/api/v1/members", { token });
    expect(family.status).toBe(403);
    expect(family.body.error.code).toBe("forbidden");

    const device = await app.request("GET", `/api/v1/devices/${member.deviceId}`, { token: admin.token });
    expect(device.body.data.status).toBe("revoked");
  });
});
