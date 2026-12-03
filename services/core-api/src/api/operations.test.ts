import { afterEach, describe, expect, it } from "vitest";
import {
  ADMIN_PASSWORD,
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

function envelope(recipientType: "device" | "admin_key", recipientId: string) {
  return {
    recipientType,
    recipientId,
    wrappedKey: `wrapped-key-for-${recipientId.slice(0, 12)}-000000`,
    alg: "x25519",
  };
}

async function family(instance: TestApp) {
  const admin = await setupAdmin(instance);
  const member = await onboardMember(instance, admin);
  const created = await instance.request("POST", "/api/v1/conversations", {
    token: admin.token,
    body: { kind: "direct", memberIds: [member.memberId] },
  });
  expect(created.status).toBe(201);
  return { admin, member, conversationId: created.body.data.id as string };
}

async function envelopeSet(instance: TestApp, token: string, conversationId: string) {
  const devices = await instance.request(
    "GET",
    `/api/v1/conversations/${conversationId}/keys`,
    { token },
  );
  expect(devices.status).toBe(200);
  const adminKeys = await instance.request("GET", "/api/v1/admin/keys/public", { token });
  expect(adminKeys.status).toBe(200);
  return [
    ...(devices.body.data.items as { deviceId: string }[]).map((device) =>
      envelope("device", device.deviceId),
    ),
    ...(adminKeys.body.data.items as { id: string }[]).map((key) => envelope("admin_key", key.id)),
  ];
}

async function useR2AsDefault(instance: TestApp, token: string) {
  const response = await instance.request(
    "POST",
    "/api/v1/storage/providers/sp-cloudflare-r2/default",
    { token },
  );
  expect(response.status).toBe(200);
}

async function uploadManagedAttachment(
  instance: TestApp,
  session: { token: string; deviceId: string },
  conversationId: string,
  content: Uint8Array,
  name = "note.txt",
) {
  const authorize = await instance.request("POST", "/api/v1/attachments/upload-authorize", {
    token: session.token,
    deviceId: session.deviceId,
    body: {
      conversationId,
      name,
      mimeType: "text/plain",
      sizeBytes: content.byteLength,
    },
  });
  expect(authorize.status).toBe(201);
  const attachmentId = authorize.body.data.attachmentId as string;
  const uploaded = await instance.request(
    "POST",
    `/api/v1/attachments/${attachmentId}/content`,
    {
      token: session.token,
      deviceId: session.deviceId,
      rawBody: content as unknown as BodyInit,
      headers: {
        "content-type": "text/plain",
        "content-length": String(content.byteLength),
      },
    },
  );
  expect(uploaded.status).toBe(200);
  expect(uploaded.body.data.status).toBe("stored");
  return { attachmentId, encryptionMode: authorize.body.data.encryptionMode as string };
}

describe("storage providers and attachments", () => {
  it("reports honest provider capabilities and rejects unsupported providers", async () => {
    app = createTestApp();
    const { admin, member } = await family(app);

    const overview = await app.request("GET", "/api/v1/storage/overview", { token: admin.token });
    expect(overview.status).toBe(200);
    const providers = overview.body.data.providers as any[];
    const byId = new Map(providers.map((provider) => [provider.id, provider]));
    expect(byId.size).toBe(4);
    expect(byId.get("sp-cloudflare-r2")!.status).toBe("connected");
    expect(byId.get("sp-google-drive")!.status).toBe("disconnected");
    expect(byId.get("sp-sftp")!.status).toBe("unsupported");
    expect(byId.get("sp-sftp")!.capabilities.supported).toBe(false);

    const unsupportedTest = await app.request(
      "POST",
      "/api/v1/storage/providers/sp-sftp/test",
      { token: admin.token },
    );
    expect(unsupportedTest.status).toBe(409);
    expect(unsupportedTest.body.error.code).toBe("unsupported");

    const unsupportedDefault = await app.request(
      "POST",
      "/api/v1/storage/providers/sp-sftp/default",
      { token: admin.token },
    );
    expect(unsupportedDefault.status).toBe(409);
    expect(unsupportedDefault.body.error.code).toBe("provider_not_connected");

    const r2 = await app.request("POST", "/api/v1/storage/providers/sp-cloudflare-r2/test", {
      token: admin.token,
    });
    expect(r2.status).toBe(200);
    expect(r2.body.data.status).toBe("connected");
    // R2 exposes no quota API, so the snapshot must not invent a limit.
    expect(r2.body.data.quota.limitBytes).toBeNull();

    const denied = await app.request("GET", "/api/v1/storage/overview", {
      token: member.token,
    });
    expect(denied.status).toBe(403);
  });

  it("stores, downloads, and controls access to managed attachments", async () => {
    app = createTestApp();
    const { admin, member, conversationId } = await family(app);
    const outsider = await onboardMember(app, admin, "outsider@example.test");
    await useR2AsDefault(app, admin.token);
    const envelopes = await envelopeSet(app, admin.token, conversationId);
    const content = new TextEncoder().encode("managed-attachment-content-0001");
    const { attachmentId } = await uploadManagedAttachment(
      app,
      admin,
      conversationId,
      content,
    );

    const memberMetadata = await app.request("GET", `/api/v1/attachments/${attachmentId}`, {
      token: member.token,
    });
    expect(memberMetadata.status).toBe(200);
    expect(memberMetadata.body.data.status).toBe("stored");
    expect(memberMetadata.body.data.checksum.source).toBe("server");

    const download = await app.request("GET", `/api/v1/attachments/${attachmentId}/content`, {
      token: member.token,
    });
    expect(download.status).toBe(200);
    expect(download.body.raw).toBe("managed-attachment-content-0001");
    expect(download.headers.get("x-content-type-options")).toBe("nosniff");

    const outsiderView = await app.request("GET", `/api/v1/attachments/${attachmentId}`, {
      token: outsider.token,
    });
    expect(outsiderView.status).toBe(403);

    const keys = await app.request(
      "POST",
      `/api/v1/attachments/${attachmentId}/keys`,
      { token: admin.token, deviceId: admin.deviceId, body: { envelopes } },
    );
    expect(keys.status).toBe(200);

    const message = await app.request(
      "POST",
      `/api/v1/conversations/${conversationId}/messages`,
      {
        token: admin.token,
        deviceId: admin.deviceId,
        body: {
          kind: "text",
          ciphertext: "ciphertext-attachment-message-0000000001",
          encryptionMode: "managed",
          envelopes,
        },
      },
    );
    expect(message.status).toBe(201);

    const attach = await app.request("POST", `/api/v1/attachments/${attachmentId}/attach`, {
      token: admin.token,
      body: { messageId: message.body.data.id },
    });
    expect(attach.status).toBe(200);

    const withEnvelope = await app.request("GET", `/api/v1/attachments/${attachmentId}`, {
      token: admin.token,
      deviceId: admin.deviceId,
    });
    expect(withEnvelope.body.data.envelope.wrappedKey).toContain(admin.deviceId.slice(0, 12));

    const adminAccess = await app.request(
      "POST",
      `/api/v1/attachments/${attachmentId}/admin-access`,
      {
        token: admin.token,
        reauth: await app.reauth(admin.token, ADMIN_PASSWORD),
        body: { reason: "Owner requested file review", deviceId: admin.deviceId },
      },
    );
    expect(adminAccess.status).toBe(200);
    expect(adminAccess.body.raw).toBe("managed-attachment-content-0001");
    expect(adminAccess.headers.get("x-kinova-admin-envelopes")).toBeTruthy();

    const archive = await app.request("POST", `/api/v1/attachments/${attachmentId}/archive`, {
      token: admin.token,
    });
    expect(archive.status).toBe(200);
    expect(archive.body.data.status).toBe("archived");
    const restore = await app.request("POST", `/api/v1/attachments/${attachmentId}/restore`, {
      token: admin.token,
    });
    expect(restore.body.data.status).toBe("stored");

    const removed = await app.request("DELETE", `/api/v1/attachments/${attachmentId}`, {
      token: admin.token,
    });
    expect(removed.status).toBe(200);
    const gone = await app.request("GET", `/api/v1/attachments/${attachmentId}`, {
      token: admin.token,
    });
    expect(gone.status).toBe(404);
  });

  it("refuses administrator access to E2EE files and rejects oversized session uploads", async () => {
    app = createTestApp();
    const { admin, conversationId } = await family(app);
    await useR2AsDefault(app, admin.token);
    const content = new TextEncoder().encode("e2ee-attachment-content-00001");
    const { attachmentId, encryptionMode } = await uploadManagedAttachment(
      app,
      admin,
      conversationId,
      content,
    );
    expect(encryptionMode).toBe("managed");

    const switched = await app.request("POST", "/api/v1/settings/encryption-mode", {
      token: admin.token,
      reauth: await app.reauth(admin.token, ADMIN_PASSWORD),
      body: { mode: "e2ee", reason: "Strengthen privacy for new files" },
    });
    expect(switched.status).toBe(200);

    const e2eeContent = new TextEncoder().encode("e2ee-file-second-content-0001");
    const e2ee = await uploadManagedAttachment(app, admin, conversationId, e2eeContent, "secret.txt");
    expect(e2ee.encryptionMode).toBe("e2ee");

    const adminAccess = await app.request(
      "POST",
      `/api/v1/attachments/${e2ee.attachmentId}/admin-access`,
      {
        token: admin.token,
        reauth: await app.reauth(admin.token, ADMIN_PASSWORD),
        body: { reason: "Attempt E2EE file access", deviceId: admin.deviceId },
      },
    );
    expect(adminAccess.status).toBe(403);
    expect(adminAccess.body.error.code).toBe("admin_access_denied_e2ee");

    const noLengthAuthorize = await app.request("POST", "/api/v1/attachments/upload-authorize", {
      token: admin.token,
      deviceId: admin.deviceId,
      body: { conversationId, name: "pending.txt", mimeType: "text/plain", sizeBytes: 3 },
    });
    expect(noLengthAuthorize.status).toBe(201);
    const noLength = await app.request(
      "POST",
      `/api/v1/attachments/${noLengthAuthorize.body.data.attachmentId}/content`,
      { token: admin.token, deviceId: admin.deviceId, rawBody: new Uint8Array(3) as unknown as BodyInit },
    );
    expect(noLength.status).toBe(411);

    const mismatchAuthorize = await app.request("POST", "/api/v1/attachments/upload-authorize", {
      token: admin.token,
      deviceId: admin.deviceId,
      body: { conversationId, name: "mismatch.txt", mimeType: "text/plain", sizeBytes: 3 },
    });
    expect(mismatchAuthorize.status).toBe(201);
    const sizeMismatch = await app.request(
      "POST",
      `/api/v1/attachments/${mismatchAuthorize.body.data.attachmentId}/content`,
      {
        token: admin.token,
        deviceId: admin.deviceId,
        rawBody: new Uint8Array(3) as unknown as BodyInit,
        headers: { "content-length": "5" },
      },
    );
    expect(sizeMismatch.status).toBe(400);
    expect(sizeMismatch.body.error.code).toBe("size_mismatch");
  });
});

describe("central settings", () => {
  it("validates values, records history, and protects sensitive settings", async () => {
    app = createTestApp();
    const { admin, member } = await family(app);

    const memberList = await app.request("GET", "/api/v1/settings", { token: member.token });
    expect(memberList.status).toBe(403);

    const list = await app.request("GET", "/api/v1/settings", { token: admin.token });
    expect(list.status).toBe(200);
    expect((list.body.data.items as any[]).length).toBeGreaterThan(10);
    expect((list.body.data.groups as any[]).some((group) => group.group === "encryption")).toBe(true);

    const unknown = await app.request("PATCH", "/api/v1/settings/general.unknown", {
      token: admin.token,
      body: { value: "x" },
    });
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe("unknown_setting");

    const invalid = await app.request("PATCH", "/api/v1/settings/devices.maxPerMember", {
      token: admin.token,
      body: { value: "many" },
    });
    expect(invalid.status).toBe(400);

    const updated = await app.request("PATCH", "/api/v1/settings/general.appName", {
      token: admin.token,
      body: { value: "Kinova Operations" },
    });
    expect(updated.status).toBe(200);
    expect(updated.body.data.value).toBe("Kinova Operations");
    expect(updated.body.data.group).toBe("general");

    const history = await app.request("GET", "/api/v1/settings/general.appName/history", {
      token: admin.token,
    });
    expect(history.status).toBe(200);
    expect(history.body.data.items[0].to).toBe("Kinova Operations");

    const dedicated = await app.request("PATCH", "/api/v1/settings/encryption.mode", {
      token: admin.token,
      body: { value: "e2ee" },
    });
    expect(dedicated.status).toBe(400);
    expect(dedicated.body.error.code).toBe("dedicated_endpoint_required");

    const bulk = await app.request("PATCH", "/api/v1/settings", {
      token: admin.token,
      body: {
        settings: {
          "messaging.receipts": false,
          "cleanup.orphanAgeHours": 48,
        },
      },
    });
    expect(bulk.status).toBe(200);
    expect(bulk.body.data.updated).toEqual(
      expect.arrayContaining(["messaging.receipts", "cleanup.orphanAgeHours"]),
    );

    const bulkUnknown = await app.request("PATCH", "/api/v1/settings", {
      token: admin.token,
      body: { settings: { "does.not.exist": 1 } },
    });
    expect(bulkUnknown.status).toBe(400);

    const audit = await app.request("GET", "/api/v1/audit?action=settings.change", {
      token: admin.token,
    });
    expect(audit.status).toBe(200);
    expect((audit.body.data.items as any[]).length).toBeGreaterThanOrEqual(3);
  });
});

describe("backup and recovery", () => {
  it("runs an encrypted backup, verifies it, and restores settings only", async () => {
    app = createTestApp();
    const { admin, member } = await family(app);
    await useR2AsDefault(app, admin.token);

    await app.request("PATCH", "/api/v1/settings/general.appName", {
      token: admin.token,
      body: { value: "Kinova Backed Up" },
    });
    const run = await app.request("POST", "/api/v1/backups/run", {
      token: admin.token,
      body: { scope: ["settings", "members", "devices"] },
    });
    expect(run.status).toBe(201);
    const backupId = run.body.data.jobId as string;
    expect(run.body.data.status).toBe("success");
    expect(run.body.data.checksum).toMatch(/^[a-f0-9]{64}$/);

    const verified = await app.request("POST", `/api/v1/backups/${backupId}/verify`, {
      token: admin.token,
    });
    expect(verified.status).toBe(200);
    expect(verified.body.data.valid).toBe(true);

    await app.request("PATCH", "/api/v1/settings/general.appName", {
      token: admin.token,
      body: { value: "Kinova Changed Later" },
    });

    const preview = await app.request("POST", `/api/v1/backups/${backupId}/restore/preview`, {
      token: admin.token,
    });
    expect(preview.status).toBe(200);
    expect(
      (preview.body.data.settingsChanges as any[]).some(
        (change) => change.key === "general.appName" && change.backup === "Kinova Backed Up",
      ),
    ).toBe(true);
    expect(preview.body.data.restorableScopes).toEqual(["settings"]);

    const withoutConfirmation = await app.request(
      "POST",
      `/api/v1/backups/${backupId}/restore`,
      {
        token: admin.token,
        reauth: await app.reauth(admin.token, ADMIN_PASSWORD),
        body: { reason: "Restore after migration drill", confirmation: "yes" },
      },
    );
    expect(withoutConfirmation.status).toBe(400);
    expect(withoutConfirmation.body.error.code).toBe("confirmation_required");

    const restored = await app.request("POST", `/api/v1/backups/${backupId}/restore`, {
      token: admin.token,
      reauth: await app.reauth(admin.token, ADMIN_PASSWORD),
      body: {
        reason: "Restore after migration drill",
        confirmation: "RESTORE",
        scope: ["settings"],
      },
    });
    expect(restored.status).toBe(200);
    expect(restored.body.data.appliedSettings).toContain("general.appName");

    const settings = await app.request("GET", "/api/v1/settings", { token: admin.token });
    const appName = (settings.body.data.items as any[]).find(
      (item) => item.key === "general.appName",
    );
    expect(appName.value).toBe("Kinova Backed Up");

    const unsupported = await app.request("POST", `/api/v1/backups/${backupId}/restore`, {
      token: admin.token,
      reauth: await app.reauth(admin.token, ADMIN_PASSWORD),
      body: {
        reason: "Attempt full restore through API",
        confirmation: "RESTORE",
        scope: ["settings", "members"],
      },
    });
    expect(unsupported.status).toBe(422);
    expect(unsupported.body.error.code).toBe("restore_scope_unsupported");

    const list = await app.request("GET", "/api/v1/backups", { token: admin.token });
    expect(list.status).toBe(200);
    expect(list.body.data.backupKeyConfigured).toBe(true);
    expect(list.body.data.scheduleRunner).toBe(false);
    expect((list.body.data.jobs as any[]).some((job) => job.id === backupId)).toBe(true);

    const policy = await app.request("PUT", "/api/v1/backups/policy", {
      token: admin.token,
      body: { scope: ["settings"], keepCopies: 3, scheduleCron: "0 3 * * *" },
    });
    expect(policy.status).toBe(200);
    const readPolicy = await app.request("GET", "/api/v1/backups/policy", {
      token: admin.token,
    });
    expect(readPolicy.body.data.policy.keepCopies).toBe(3);
    expect(readPolicy.body.data.scheduleRunner).toBe(false);

    const badCron = await app.request("PUT", "/api/v1/backups/policy", {
      token: admin.token,
      body: { scheduleCron: "not a cron" },
    });
    expect(badCron.status).toBe(400);

    const denied = await app.request("GET", "/api/v1/backups", { token: member.token });
    expect(denied.status).toBe(403);
  });
});

describe("monitoring and audit", () => {
  it("reports measurable state and detects audit tampering", async () => {
    app = createTestApp();
    const { admin, conversationId } = await family(app);
    await useR2AsDefault(app, admin.token);

    const summary = await app.request("GET", "/api/v1/monitoring/summary", {
      token: admin.token,
    });
    expect(summary.status).toBe(200);
    expect(summary.body.data.members.active).toBe(2);
    expect(summary.body.data.conversations.active).toBe(1);
    expect(summary.body.data.database.status).toBe("ok");
    expect(summary.body.data.storage.status).toBe("ok");
    expect(summary.body.data.providers).toHaveLength(4);
    expect(Array.isArray(summary.body.data.recentEvents)).toBe(true);

    const alerts = await app.request("GET", "/api/v1/monitoring/alerts", {
      token: admin.token,
    });
    expect(alerts.status).toBe(200);
    expect(Array.isArray(alerts.body.data.alerts)).toBe(true);
    expect(
      (alerts.body.data.alerts as any[]).some((alert) => alert.code === "no_connected_provider"),
    ).toBe(false);

    const events = await app.request("GET", "/api/v1/monitoring/events", {
      token: admin.token,
    });
    expect(events.status).toBe(200);
    const errors = await app.request("GET", "/api/v1/monitoring/errors", {
      token: admin.token,
    });
    expect(errors.status).toBe(200);
    const accessLogs = await app.request("GET", "/api/v1/monitoring/access-logs", {
      token: admin.token,
    });
    expect(accessLogs.status).toBe(200);
    expect(accessLogs.body.data.items).toEqual([]);

    const initialVerify = await app.request("GET", "/api/v1/audit/verify", {
      token: admin.token,
    });
    expect(initialVerify.status).toBe(200);
    expect(initialVerify.body.data.valid).toBe(true);

    const list = await app.request("GET", `/api/v1/audit?targetType=conversation`, {
      token: admin.token,
    });
    expect(list.status).toBe(200);
    const entry = (list.body.data.items as any[])[0];
    expect(entry.targetType).toBe("conversation");
    expect(entry.hash).toMatch(/^[a-f0-9]{64}$/);

    app!.sqlite.raw
      .prepare("UPDATE audit_logs SET detail_json = ? WHERE id = ?")
      .run('"tampered"', entry.id);

    const tampered = await app.request("GET", "/api/v1/audit/verify", {
      token: admin.token,
    });
    expect(tampered.status).toBe(200);
    expect(tampered.body.data.valid).toBe(false);
    expect(tampered.body.data.brokenAt.reason).toBe("hash_mismatch");
    expect(tampered.body.data.brokenAt.id).toBe(entry.id);

    const csv = await app.request("GET", "/api/v1/audit/export", { token: admin.token });
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect(csv.body.raw.startsWith('"seq"')).toBe(true);
    expect(csv.body.raw).toContain('"action"');

    const denied = await app.request("GET", "/api/v1/audit", { token: "kva_invalid" });
    expect(denied.status).toBe(401);

    const conversationAudit = await app.request(
      "GET",
      "/api/v1/audit?action=conversation.create",
      { token: admin.token },
    );
    expect(conversationAudit.status).toBe(200);
    expect(
      (conversationAudit.body.data.items as any[]).some(
        (row) => row.targetId === conversationId,
      ),
    ).toBe(true);
  });
});