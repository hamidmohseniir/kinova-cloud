import { describe, expect, it } from "vitest";
import { createInitialState } from "../mock/data";

const state = createInitialState();

describe("mock state invariants", () => {
  it("keeps identifiers unique per collection", () => {
    const collections = {
      members: state.members.map((entry) => entry.id),
      devices: state.devices.map((entry) => entry.id),
      invites: state.invites.map((entry) => entry.id),
      conversations: state.conversations.map((entry) => entry.id),
      messages: state.messages.map((entry) => entry.id),
      files: state.files.map((entry) => entry.id),
      providers: state.providers.map((entry) => entry.id),
      backups: state.backups.map((entry) => entry.id),
      events: state.events.map((entry) => entry.id),
      settings: state.settings.map((entry) => entry.id),
    };
    for (const [name, ids] of Object.entries(collections)) {
      expect(new Set(ids).size, `${name} contains duplicate ids`).toBe(ids.length);
    }
  });

  it("has exactly one default storage provider and covers every provider kind", () => {
    expect(state.providers.filter((provider) => provider.isDefault)).toHaveLength(1);
    const kinds = new Set(state.providers.map((provider) => provider.kind));
    expect(kinds).toEqual(new Set(["googleDrive", "r2", "sftp", "s3"]));
  });

  it("keeps references pointing at existing records", () => {
    const memberIds = new Set(state.members.map((member) => member.id));
    const conversationIds = new Set(state.conversations.map((conversation) => conversation.id));
    const providerIds = new Set(state.providers.map((provider) => provider.id));

    state.devices.forEach((device) => expect(memberIds.has(device.memberId)).toBe(true));
    state.conversations.forEach((conversation) => {
      conversation.memberIds.forEach((memberId) => expect(memberIds.has(memberId)).toBe(true));
    });
    state.messages.forEach((message) => {
      expect(conversationIds.has(message.conversationId)).toBe(true);
      expect(memberIds.has(message.senderId)).toBe(true);
    });
    state.files.forEach((file) => {
      expect(providerIds.has(file.providerId)).toBe(true);
      if (file.conversationId) expect(conversationIds.has(file.conversationId)).toBe(true);
    });
    state.backups.forEach((backup) => expect(providerIds.has(backup.destinationId)).toBe(true));
    state.adminAccess.forEach((report) =>
      expect(conversationIds.has(report.conversationId)).toBe(true),
    );
    expect(memberIds.has(state.admin.memberId)).toBe(true);
  });

  it("documents encryption mode and key state", () => {
    expect(["managed", "e2ee"]).toContain(state.encryption.mode);
    expect(state.encryption.history.length).toBeGreaterThan(0);
    expect(state.key.version).toBeGreaterThanOrEqual(1);
    expect(state.key.backups).toBeGreaterThanOrEqual(0);
    const policies = new Set(state.messages.map((message) => message.encryption));
    policies.forEach((policy) => expect(["managed", "e2ee"]).toContain(policy));
  });

  it("covers the thirteen settings groups", () => {
    const groups = state.settings.map((setting) => setting.group);
    expect(new Set(groups).size).toBe(13);
  });

  it("contains no credential-shaped mock data", () => {
    const serialized = JSON.stringify(state);
    expect(serialized).not.toMatch(/AIza[0-9A-Za-z_-]{20,}/);
    expect(serialized).not.toMatch(/sk_live_/);
    expect(serialized).not.toMatch(/-----BEGIN [A-Z ]+PRIVATE KEY-----/);
    expect(serialized).not.toMatch(/Bearer [A-Za-z0-9._-]{20,}/);
  });

  it("covers healthy, degraded and failure states for realistic screens", () => {
    const healthStatuses = new Set(state.health.map((service) => service.status));
    expect(healthStatuses.has("healthy")).toBe(true);
    expect(healthStatuses.has("degraded")).toBe(true);
    expect(state.backups.some((backup) => backup.status === "failed")).toBe(true);
    expect(state.files.some((file) => file.status === "orphan")).toBe(true);
    expect(state.invites.some((invite) => invite.status === "expired")).toBe(true);
  });
});
