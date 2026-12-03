import { KinovaApiClient } from "./client";
import type { ListResponse, Paged, PaginationMeta } from "./types";
import type {
  AdminAccessLogRecord,
  AdminKeyRecord,
  AdminProfileRecord,
  AlertRecord,
  ApiErrorRecord,
  AttachmentRecord,
  AuditRecord,
  AuditVerifyResult,
  BackupJobRecord,
  BackupList,
  BackupPolicy,
  ConversationRecord,
  CreateMemberResult,
  CreatedInvitation,
  CurrentUserResponse,
  DeviceRecord,
  EncryptionMode,
  EncryptionModeResult,
  InvitationRecord,
  LoginHistoryRecord,
  MemberRecord,
  MemberRole,
  MessageRecord,
  MonitoringSummary,
  ProviderActionResult,
  ProviderRecord,
  SessionRecord,
  SettingHistoryEntry,
  SettingsResponse,
  StorageOverview,
  SystemEventRecord,
} from "./types";

export interface AdminRequestOptions {
  reauthToken?: string;
}

function query(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

type Meta = Record<string, unknown>;

function paginationMeta(meta: Meta): PaginationMeta {
  return {
    page: Number(meta["page"] ?? 1),
    pageSize: Number(meta["pageSize"] ?? 0),
    total: Number(meta["total"] ?? 0),
  };
}

/**
 * Typed admin operations over the documented Kinova API. Every method maps to
 * exactly one backend route; nothing here invents capabilities the server lacks.
 */
export class KinovaAdminApi {
  constructor(readonly client: KinovaApiClient) {}

  // ---- identity and sessions -------------------------------------------------
  me(): Promise<CurrentUserResponse> {
    return this.client.request<CurrentUserResponse>("/api/v1/auth/me");
  }

  sessions(): Promise<ListResponse<SessionRecord>> {
    return this.client.request("/api/v1/auth/sessions");
  }

  async revokeSession(id: string): Promise<void> {
    await this.client.request(`/api/v1/auth/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
  }

  async loginHistory(pageSize = 50): Promise<Paged<LoginHistoryRecord>> {
    const response = await this.client.requestWithMeta<ListResponse<LoginHistoryRecord>>(
      `/api/v1/auth/login-history?pageSize=${pageSize}`,
    );
    return { items: response.data.items, meta: paginationMeta(response.meta) };
  }

  // ---- members ---------------------------------------------------------------
  async listMembers(pageSize = 100): Promise<Paged<MemberRecord>> {
    const response = await this.client.requestWithMeta<ListResponse<MemberRecord>>(
      `/api/v1/members?pageSize=${pageSize}`,
    );
    return { items: response.data.items, meta: paginationMeta(response.meta) };
  }

  getMember(id: string): Promise<MemberRecord> {
    return this.client.request(`/api/v1/members/${encodeURIComponent(id)}`);
  }

  createMember(input: {
    name: string;
    email: string;
    role?: MemberRole;
    note?: string;
  }): Promise<CreateMemberResult> {
    return this.client.request("/api/v1/members", { method: "POST", body: input });
  }

  updateMember(
    id: string,
    patch: { name?: string; note?: string | null; role?: MemberRole; status?: MemberRecord["status"] },
  ): Promise<MemberRecord> {
    return this.client.request(`/api/v1/members/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: patch,
    });
  }

  memberDevices(id: string): Promise<ListResponse<DeviceRecord>> {
    return this.client.request(`/api/v1/members/${encodeURIComponent(id)}/devices`);
  }

  // ---- invitations -----------------------------------------------------------
  invitations(): Promise<ListResponse<InvitationRecord>> {
    return this.client.request("/api/v1/invitations");
  }

  createInvitation(input: {
    expiresInHours: number;
    maxUses: number;
    note?: string;
  }): Promise<{ invitation: CreatedInvitation }> {
    return this.client.request("/api/v1/invitations", { method: "POST", body: input });
  }

  async revokeInvitation(id: string): Promise<void> {
    await this.client.request(`/api/v1/invitations/${encodeURIComponent(id)}/revoke`, {
      method: "POST",
      body: {},
    });
  }

  // ---- devices ---------------------------------------------------------------
  devices(): Promise<ListResponse<DeviceRecord>> {
    return this.client.request("/api/v1/devices");
  }

  revokeDevice(id: string, reason: string, options: AdminRequestOptions = {}): Promise<{ revoked: true }> {
    return this.client.request(`/api/v1/devices/${encodeURIComponent(id)}/revoke`, {
      method: "POST",
      body: { reason },
      reauthToken: options.reauthToken,
    });
  }

  // ---- conversations ---------------------------------------------------------
  async conversations(pageSize = 100): Promise<Paged<ConversationRecord>> {
    const response = await this.client.requestWithMeta<ListResponse<ConversationRecord>>(
      `/api/v1/conversations?pageSize=${pageSize}`,
    );
    return { items: response.data.items, meta: paginationMeta(response.meta) };
  }

  conversation(id: string): Promise<ConversationRecord> {
    return this.client.request(`/api/v1/conversations/${encodeURIComponent(id)}`);
  }

  messages(id: string, limit = 50): Promise<ListResponse<MessageRecord>> {
    return this.client.request(
      `/api/v1/conversations/${encodeURIComponent(id)}/messages?limit=${limit}`,
    );
  }

  // ---- storage providers -----------------------------------------------------
  storageOverview(): Promise<StorageOverview> {
    return this.client.request("/api/v1/storage/overview");
  }

  providers(): Promise<ListResponse<ProviderRecord>> {
    return this.client.request("/api/v1/storage/providers");
  }

  testProvider(id: string): Promise<ProviderActionResult> {
    return this.client.request(`/api/v1/storage/providers/${encodeURIComponent(id)}/test`, {
      method: "POST",
      body: {},
    });
  }

  connectProvider(id: string): Promise<ProviderActionResult> {
    return this.client.request(`/api/v1/storage/providers/${encodeURIComponent(id)}/connect`, {
      method: "POST",
      body: {},
    });
  }

  disconnectProvider(id: string): Promise<{ disconnected: true }> {
    return this.client.request(`/api/v1/storage/providers/${encodeURIComponent(id)}/disconnect`, {
      method: "POST",
      body: {},
    });
  }

  setDefaultProvider(id: string): Promise<{ defaultProviderId: string }> {
    return this.client.request(`/api/v1/storage/providers/${encodeURIComponent(id)}/default`, {
      method: "POST",
      body: {},
    });
  }

  // ---- attachments -----------------------------------------------------------
  async attachments(pageSize = 100): Promise<Paged<AttachmentRecord>> {
    const response = await this.client.requestWithMeta<ListResponse<AttachmentRecord>>(
      `/api/v1/attachments?pageSize=${pageSize}`,
    );
    return { items: response.data.items, meta: paginationMeta(response.meta) };
  }

  orphans(): Promise<ListResponse<AttachmentRecord>> {
    return this.client.request("/api/v1/attachments/orphans");
  }

  cleanupOrphans(): Promise<unknown> {
    return this.client.request("/api/v1/attachments/cleanup", { method: "POST", body: {} });
  }

  archiveAttachment(id: string): Promise<unknown> {
    return this.client.request(`/api/v1/attachments/${encodeURIComponent(id)}/archive`, {
      method: "POST",
      body: {},
    });
  }

  restoreAttachment(id: string): Promise<unknown> {
    return this.client.request(`/api/v1/attachments/${encodeURIComponent(id)}/restore`, {
      method: "POST",
      body: {},
    });
  }

  async deleteAttachment(id: string): Promise<void> {
    await this.client.request(`/api/v1/attachments/${encodeURIComponent(id)}`, { method: "DELETE" });
  }

  // ---- settings --------------------------------------------------------------
  settings(): Promise<SettingsResponse> {
    return this.client.request("/api/v1/settings");
  }

  updateSettings(settings: Record<string, string | number | boolean>): Promise<{ updated: string[] }> {
    return this.client.request("/api/v1/settings", {
      method: "PATCH",
      body: { settings },
    });
  }

  settingHistory(key: string): Promise<ListResponse<SettingHistoryEntry>> {
    return this.client.request(`/api/v1/settings/${encodeURIComponent(key)}/history`);
  }

  changeEncryptionMode(
    mode: EncryptionMode,
    reason: string,
    options: AdminRequestOptions = {},
  ): Promise<EncryptionModeResult> {
    return this.client.request("/api/v1/settings/encryption-mode", {
      method: "POST",
      body: { mode, reason },
      reauthToken: options.reauthToken,
    });
  }

  // ---- backups ---------------------------------------------------------------
  backups(): Promise<BackupList> {
    return this.client.request("/api/v1/backups");
  }

  runBackup(input: { scope?: string[]; destinationProviderId?: string } = {}): Promise<BackupJobRecord> {
    return this.client.request("/api/v1/backups/run", { method: "POST", body: input });
  }

  verifyBackup(id: string): Promise<{ valid: boolean; checksum: string; expectedChecksum: string; verifiedAt: string | null }> {
    return this.client.request(`/api/v1/backups/${encodeURIComponent(id)}/verify`, {
      method: "POST",
      body: {},
    });
  }

  previewRestore(id: string): Promise<unknown> {
    return this.client.request(`/api/v1/backups/${encodeURIComponent(id)}/restore/preview`, {
      method: "POST",
      body: {},
    });
  }

  restoreBackup(
    id: string,
    reason: string,
    options: AdminRequestOptions = {},
  ): Promise<{ restored: true; appliedSettings: unknown; scope: string[] }> {
    return this.client.request(`/api/v1/backups/${encodeURIComponent(id)}/restore`, {
      method: "POST",
      body: { reason, confirmation: "RESTORE", scope: ["settings"] },
      reauthToken: options.reauthToken,
    });
  }

  async deleteBackup(id: string): Promise<void> {
    await this.client.request(`/api/v1/backups/${encodeURIComponent(id)}`, { method: "DELETE" });
  }

  backupPolicy(): Promise<{ policy: BackupPolicy | null; scheduleRunner: false }> {
    return this.client.request("/api/v1/backups/policy");
  }

  updateBackupPolicy(input: {
    scheduleCron?: string | null;
    scope?: string[];
    destinationProviderId?: string | null;
    keepCopies?: number;
    includeSettings?: boolean;
  }): Promise<unknown> {
    return this.client.request("/api/v1/backups/policy", { method: "PUT", body: input });
  }

  // ---- monitoring ------------------------------------------------------------
  monitoringSummary(): Promise<MonitoringSummary> {
    return this.client.request("/api/v1/monitoring/summary");
  }

  alerts(): Promise<{ generatedAt: string; alerts: AlertRecord[] }> {
    return this.client.request("/api/v1/monitoring/alerts");
  }

  async systemEvents(pageSize = 100): Promise<Paged<SystemEventRecord>> {
    const response = await this.client.requestWithMeta<ListResponse<SystemEventRecord>>(
      `/api/v1/monitoring/events?pageSize=${pageSize}`,
    );
    return { items: response.data.items, meta: paginationMeta(response.meta) };
  }

  async apiErrors(pageSize = 100): Promise<Paged<ApiErrorRecord>> {
    const response = await this.client.requestWithMeta<ListResponse<ApiErrorRecord>>(
      `/api/v1/monitoring/errors?pageSize=${pageSize}`,
    );
    return { items: response.data.items, meta: paginationMeta(response.meta) };
  }

  accessLogs(): Promise<ListResponse<AdminAccessLogRecord>> {
    return this.client.request("/api/v1/monitoring/access-logs?pageSize=100");
  }

  // ---- audit -----------------------------------------------------------------
  async audit(pageSize = 100): Promise<Paged<AuditRecord>> {
    const response = await this.client.requestWithMeta<ListResponse<AuditRecord>>(
      `/api/v1/audit?pageSize=${pageSize}`,
    );
    return { items: response.data.items, meta: paginationMeta(response.meta) };
  }

  verifyAudit(): Promise<AuditVerifyResult> {
    return this.client.request("/api/v1/audit/verify");
  }

  auditEntry(id: string): Promise<AuditRecord> {
    return this.client.request(`/api/v1/audit/${encodeURIComponent(id)}`);
  }

  exportAuditCsv(): Promise<{ status: number; body: string; contentType: string }> {
    return this.client.requestRaw("/api/v1/audit/export");
  }

  // ---- administrator profile and keys ---------------------------------------
  adminProfile(): Promise<AdminProfileRecord> {
    return this.client.request("/api/v1/admin/me");
  }

  adminKeys(): Promise<ListResponse<AdminKeyRecord>> {
    return this.client.request("/api/v1/admin/keys");
  }
}
