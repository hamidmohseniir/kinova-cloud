import { afterEach, describe, expect, it } from "vitest";
import {
  ADMIN_PASSWORD,
  createTestApp,
  onboardMember,
  setupAdmin,
  type AdminSession,
  type OnboardedMember,
  type TestApp,
} from "../testing/harness.js";

let app: TestApp | null = null;

afterEach(() => {
  app?.close();
  app = null;
});

interface RecipientKey {
  recipientType: "device" | "admin_key";
  recipientId: string;
  wrappedKey: string;
  alg: string;
}

function envelope(recipientType: "device" | "admin_key", recipientId: string): RecipientKey {
  return {
    recipientType,
    recipientId,
    wrappedKey: `wrapped-key-for-${recipientId.slice(0, 12)}-000000`,
    alg: "x25519",
  };
}

async function keyMaterial(instance: TestApp, token: string, conversationId: string) {
  const devices = await instance.request(
    "GET",
    `/api/v1/conversations/${conversationId}/keys`,
    { token },
  );
  expect(devices.status).toBe(200);
  const adminKeys = await instance.request("GET", "/api/v1/admin/keys/public", { token });
  expect(adminKeys.status).toBe(200);
  return {
    devices: devices.body.data.items as { deviceId: string }[],
    adminKeys: adminKeys.body.data.items as { id: string }[],
  };
}

async function createDirect(
  instance: TestApp,
  creatorToken: string,
  otherMemberId: string,
): Promise<string> {
  const response = await instance.request("POST", "/api/v1/conversations", {
    token: creatorToken,
    body: { kind: "direct", memberIds: [otherMemberId] },
  });
  expect(response.status).toBe(201);
  return response.body.data.id as string;
}

async function sendMessage(
  instance: TestApp,
  input: {
    token: string;
    deviceId: string;
    conversationId: string;
    ciphertext?: string;
    mode?: string;
    envelopes?: RecipientKey[];
    idempotencyKey?: string;
  },
) {
  const headers: Record<string, string> = {};
  if (input.idempotencyKey) headers["idempotency-key"] = input.idempotencyKey;
  return instance.request("POST", `/api/v1/conversations/${input.conversationId}/messages`, {
    token: input.token,
    deviceId: input.deviceId,
    headers,
    body: {
      kind: "text",
      ciphertext: input.ciphertext ?? "encrypted-payload-".padEnd(48, "x"),
      encryptionMode: input.mode ?? "managed",
      keyVersion: 1,
      envelopes: input.envelopes ?? [],
    },
  });
}

describe("managed messaging and key envelopes", () => {
  it("requires exact device coverage and an admin envelope in managed mode", async () => {
    app = createTestApp();
    const admin = await setupAdmin(app);
    const member = await onboardMember(app, admin);
    const conversationId = await createDirect(app, admin.token, member.memberId);
    const material = await keyMaterial(app, admin.token, conversationId);
    expect(material.devices).toHaveLength(2);
    expect(material.adminKeys).toHaveLength(1);

    const missingAdmin = await sendMessage(app, {
      token: admin.token,
      deviceId: admin.deviceId,
      conversationId,
      envelopes: material.devices.map((device) => envelope("device", device.deviceId)),
    });
    expect(missingAdmin.status).toBe(400);
    expect(missingAdmin.body.error.code).toBe("admin_envelope_coverage");

    const missingDevice = await sendMessage(app, {
      token: admin.token,
      deviceId: admin.deviceId,
      conversationId,
      envelopes: [
        envelope("device", admin.deviceId),
        envelope("admin_key", material.adminKeys[0]!.id),
      ],
    });
    expect(missingDevice.status).toBe(400);
    expect(missingDevice.body.error.code).toBe("envelope_coverage");

    const wrongMode = await sendMessage(app, {
      token: admin.token,
      deviceId: admin.deviceId,
      conversationId,
      mode: "e2ee",
      envelopes: [],
    });
    expect(wrongMode.status).toBe(400);
    expect(wrongMode.body.error.code).toBe("encryption_mode_mismatch");
  });

  it("stores ciphertext once with per-device and admin envelopes, and scopes reads per device", async () => {
    app = createTestApp();
    const admin = await setupAdmin(app);
    const member = await onboardMember(app, admin);
    const conversationId = await createDirect(app, admin.token, member.memberId);
    const material = await keyMaterial(app, admin.token, conversationId);
    const ciphertext = "ciphertext-managed-payload-0000000000000001";
    const envelopes = [
      ...material.devices.map((device) => envelope("device", device.deviceId)),
      ...material.adminKeys.map((key) => envelope("admin_key", key.id)),
    ];

    const sent = await sendMessage(app, {
      token: admin.token,
      deviceId: admin.deviceId,
      conversationId,
      ciphertext,
      envelopes,
    });
    expect(sent.status).toBe(201);
    expect(sent.body.data).toMatchObject({ encryptionMode: "managed", keyVersion: 1 });
    const messageId = sent.body.data.id as string;

    const memberSend = await sendMessage(app, {
      token: member.token,
      deviceId: member.deviceId,
      conversationId,
      ciphertext: "ciphertext-from-member-000000000000000001",
      envelopes,
    });
    expect(memberSend.status).toBe(201);

    const withoutDevice = await app.request(
      "GET",
      `/api/v1/conversations/${conversationId}/messages`,
      { token: member.token },
    );
    expect(withoutDevice.status).toBe(200);
    expect(withoutDevice.body.data.items.every((item: any) => item.ciphertext === null)).toBe(true);

    const adminView = await app.request(
      "GET",
      `/api/v1/conversations/${conversationId}/messages`,
      { token: admin.token, deviceId: admin.deviceId },
    );
    const first = adminView.body.data.items.find((item: any) => item.id === messageId);
    expect(first.ciphertext).toBe(ciphertext);
    expect(first.envelope.recipientId).toBeUndefined();
    expect(first.envelope.wrappedKey).toContain(admin.deviceId.slice(0, 12));

    const memberView = await app.request(
      "GET",
      `/api/v1/conversations/${conversationId}/messages`,
      { token: member.token, deviceId: member.deviceId },
    );
    const memberCopy = memberView.body.data.items.find((item: any) => item.id === messageId);
    expect(memberCopy.envelope.wrappedKey).toContain(member.deviceId.slice(0, 12));
  });

  it("requires re-authentication and a membership for managed admin access, and records it", async () => {
    app = createTestApp();
    const admin = await setupAdmin(app);
    const member = await onboardMember(app, admin);
    const conversationId = await createDirect(app, admin.token, member.memberId);
    const material = await keyMaterial(app, admin.token, conversationId);
    const ciphertext = "ciphertext-for-admin-access-00000000000001";
    const sent = await sendMessage(app, {
      token: admin.token,
      deviceId: admin.deviceId,
      conversationId,
      ciphertext,
      envelopes: [
        ...material.devices.map((device) => envelope("device", device.deviceId)),
        ...material.adminKeys.map((key) => envelope("admin_key", key.id)),
      ],
    });
    const messageId = sent.body.data.id as string;

    const noReauth = await app.request(
      "POST",
      `/api/v1/conversations/${conversationId}/admin-access`,
      {
        token: admin.token,
        body: { reason: "Legal request from owner", deviceId: admin.deviceId, messageId },
      },
    );
    expect(noReauth.status).toBe(403);
    expect(noReauth.body.error.code).toBe("reauth_required");

    const reauthToken = await app.reauth(admin.token, ADMIN_PASSWORD);
    const access = await app.request("POST", `/api/v1/conversations/${conversationId}/admin-access`, {
      token: admin.token,
      reauth: reauthToken,
      body: { reason: "Legal request from owner", deviceId: admin.deviceId, messageId },
    });
    expect(access.status).toBe(200);
    expect(access.body.data.messages[0].ciphertext).toBe(ciphertext);
    expect(access.body.data.messages[0].envelopes[0].recipientId).toBe(material.adminKeys[0]!.id);

    const logs = await app.request("GET", "/api/v1/monitoring/access-logs", { token: admin.token });
    expect(logs.status).toBe(200);
    expect(
      logs.body.data.items.some(
        (row: any) => row.action === "view_messages" && row.reason === "Legal request from owner",
      ),
    ).toBe(true);

    const audit = await app.request("GET", "/api/v1/audit?action=admin.content.view", {
      token: admin.token,
    });
    expect(audit.status).toBe(200);
    expect(audit.body.data.items.length).toBeGreaterThan(0);
  });

  it("supports receipts, idempotent sends, search limitations, and archive enforcement", async () => {
    app = createTestApp();
    const admin = await setupAdmin(app);
    const member = await onboardMember(app, admin);
    const conversationId = await createDirect(app, admin.token, member.memberId);
    const material = await keyMaterial(app, admin.token, conversationId);
    const envelopes = [
      ...material.devices.map((device) => envelope("device", device.deviceId)),
      ...material.adminKeys.map((key) => envelope("admin_key", key.id)),
    ];
    const ciphertext = "idempotent-ciphertext-00000000000000000001";

    const first = await sendMessage(app, {
      token: member.token,
      deviceId: member.deviceId,
      conversationId,
      ciphertext,
      envelopes,
      idempotencyKey: "idem-key-000001",
    });
    expect(first.status).toBe(201);
    const second = await sendMessage(app, {
      token: member.token,
      deviceId: member.deviceId,
      conversationId,
      ciphertext,
      envelopes,
      idempotencyKey: "idem-key-000001",
    });
    expect(second.status).toBe(201);
    expect(second.body.data.id).toBe(first.body.data.id);

    const conflict = await sendMessage(app, {
      token: member.token,
      deviceId: member.deviceId,
      conversationId,
      ciphertext: "different-ciphertext-0000000000000000002",
      envelopes,
      idempotencyKey: "idem-key-000001",
    });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe("idempotency_conflict");

    const messageId = first.body.data.id as string;
    const receipt = await app.request("POST", `/api/v1/messages/${messageId}/receipts`, {
      token: admin.token,
      deviceId: admin.deviceId,
      body: { status: "read" },
    });
    expect(receipt.status).toBe(200);
    const badReceipt = await app.request("POST", `/api/v1/messages/${messageId}/receipts`, {
      token: admin.token,
      deviceId: admin.deviceId,
      body: { status: "seen" },
    });
    expect(badReceipt.status).toBe(400);

    const search = await app.request(
      "GET",
      `/api/v1/conversations/${conversationId}/search?q=hello`,
      { token: admin.token },
    );
    expect(search.status).toBe(422);
    expect(search.body.error.code).toBe("server_search_unsupported");

    const archive = await app.request("PATCH", `/api/v1/conversations/${conversationId}`, {
      token: admin.token,
      body: { status: "archived" },
    });
    expect(archive.status).toBe(200);
    const archivedSend = await sendMessage(app, {
      token: admin.token,
      deviceId: admin.deviceId,
      conversationId,
      envelopes,
    });
    expect(archivedSend.status).toBe(409);
    expect(archivedSend.body.error.code).toBe("conversation_archived");
  });

  it("hides conversations and messages from non-members (IDOR)", async () => {
    app = createTestApp();
    const admin = await setupAdmin(app);
    const member = await onboardMember(app, admin);
    const outsider = await onboardMember(app, admin, "outsider@example.test");
    const conversationId = await createDirect(app, admin.token, member.memberId);

    const get = await app.request("GET", `/api/v1/conversations/${conversationId}`, {
      token: outsider.token,
    });
    expect(get.status).toBe(404);

    const messages = await app.request(
      "GET",
      `/api/v1/conversations/${conversationId}/messages`,
      { token: outsider.token },
    );
    expect(messages.status).toBe(404);

    const addMember = await app.request(
      "POST",
      `/api/v1/conversations/${conversationId}/members`,
      { token: outsider.token, body: { memberIds: [outsider.memberId] } },
    );
    expect(addMember.status).toBe(404);
  });
});

describe("E2EE separation", () => {
  it("switches future messages to E2EE without exposing old managed content", async () => {
    app = createTestApp();
    const admin = await setupAdmin(app);
    const member = await onboardMember(app, admin);
    const conversationId = await createDirect(app, admin.token, member.memberId);
    const material = await keyMaterial(app, admin.token, conversationId);
    const managedEnvelopes = [
      ...material.devices.map((device) => envelope("device", device.deviceId)),
      ...material.adminKeys.map((key) => envelope("admin_key", key.id)),
    ];

    const managed = await sendMessage(app, {
      token: admin.token,
      deviceId: admin.deviceId,
      conversationId,
      envelopes: managedEnvelopes,
    });
    expect(managed.status).toBe(201);

    const reauthToken = await app.reauth(admin.token, ADMIN_PASSWORD);
    const switched = await app.request("POST", "/api/v1/settings/encryption-mode", {
      token: admin.token,
      reauth: reauthToken,
      body: { mode: "e2ee", reason: "Strengthen privacy for new chats" },
    });
    expect(switched.status).toBe(200);
    expect(switched.body.data).toMatchObject({ mode: "e2ee", changed: true });

    const stillManaged = await app.request(
      "POST",
      `/api/v1/conversations/${conversationId}/admin-access`,
      {
        token: admin.token,
        reauth: await app.reauth(admin.token, ADMIN_PASSWORD),
        body: {
          reason: "Verify old managed message",
          deviceId: admin.deviceId,
          messageId: managed.body.data.id,
        },
      },
    );
    expect(stillManaged.status).toBe(200);
    expect(stillManaged.body.data.messages[0].encryptionMode).toBe("managed");

    const e2eeMember = await onboardMember(app, admin, "e2ee@example.test");
    const e2eeConversation = await createDirect(app, admin.token, e2eeMember.memberId);
    const e2eeMaterial = await keyMaterial(app, admin.token, e2eeConversation);
    const deviceEnvelopes = e2eeMaterial.devices.map((device) =>
      envelope("device", device.deviceId),
    );

    const withAdminEnvelope = await sendMessage(app, {
      token: admin.token,
      deviceId: admin.deviceId,
      conversationId: e2eeConversation,
      mode: "e2ee",
      envelopes: [
        ...deviceEnvelopes,
        envelope("admin_key", e2eeMaterial.adminKeys[0]!.id),
      ],
    });
    expect(withAdminEnvelope.status).toBe(400);
    expect(withAdminEnvelope.body.error.code).toBe("e2ee_admin_envelope_forbidden");

    const sent = await sendMessage(app, {
      token: admin.token,
      deviceId: admin.deviceId,
      conversationId: e2eeConversation,
      mode: "e2ee",
      envelopes: deviceEnvelopes,
    });
    expect(sent.status).toBe(201);
    expect(sent.body.data.encryptionMode).toBe("e2ee");

    const specificAccess = await app.request(
      "POST",
      `/api/v1/conversations/${e2eeConversation}/admin-access`,
      {
        token: admin.token,
        reauth: await app.reauth(admin.token, ADMIN_PASSWORD),
        body: {
          reason: "Attempt E2EE access",
          deviceId: admin.deviceId,
          messageId: sent.body.data.id,
        },
      },
    );
    expect(specificAccess.status).toBe(403);
    expect(specificAccess.body.error.code).toBe("admin_access_denied_e2ee");

    const bulkAccess = await app.request(
      "POST",
      `/api/v1/conversations/${e2eeConversation}/admin-access`,
      {
        token: admin.token,
        reauth: await app.reauth(admin.token, ADMIN_PASSWORD),
        body: { reason: "Attempt bulk E2EE access", deviceId: admin.deviceId },
      },
    );
    expect(bulkAccess.status).toBe(409);
    expect(bulkAccess.body.error.code).toBe("no_managed_content");

    const managedAfterSwitch = await sendMessage(app, {
      token: admin.token,
      deviceId: admin.deviceId,
      conversationId: e2eeConversation,
      mode: "managed",
      envelopes: managedEnvelopes,
    });
    expect(managedAfterSwitch.status).toBe(400);
    expect(managedAfterSwitch.body.error.code).toBe("encryption_mode_mismatch");
  });
});
