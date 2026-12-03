import type {
  AdminAccessLogRecord,
  AdminKeyRecord,
  AdminProfileRecord,
  AlertRecord,
  ApiErrorRecord,
  AttachmentRecord,
  AuditRecord,
  BackupList,
  ConversationRecord,
  CurrentUserResponse,
  DeviceRecord,
  InvitationRecord,
  LoginHistoryRecord,
  MemberRecord,
  MessageRecord,
  MonitoringSummary,
  ProviderRecord,
  SessionRecord,
  SettingHistoryEntry,
  SettingsResponse,
  StorageOverview,
  SystemEventRecord,
} from "../lib/api/types";
import type {
  AdminProfile,
  AppState,
  Backup,
  Conversation,
  Device,
  EncryptionChange,
  FileStatus,
  HealthService,
  Invite,
  LogEvent,
  LogSeverity,
  MediaFile,
  Member,
  Message,
  Provider,
  SettingItem,
} from "./types";

export interface SnapshotInput {
  me: CurrentUserResponse;
  profile: AdminProfileRecord;
  keys: AdminKeyRecord[];
  members: MemberRecord[];
  devices: DeviceRecord[];
  invitations: InvitationRecord[];
  conversations: ConversationRecord[];
  messages: MessageRecord[];
  attachments: AttachmentRecord[];
  overview: StorageOverview;
  summary: MonitoringSummary | null;
  backups: BackupList;
  settings: SettingsResponse;
  encryptionHistory: SettingHistoryEntry[];
  audit: AuditRecord[];
  systemEvents: SystemEventRecord[];
  apiErrors: ApiErrorRecord[];
  alerts: AlertRecord[];
  accessLogs: AdminAccessLogRecord[];
  sessions: SessionRecord[];
  loginHistory: LoginHistoryRecord[];
}

function hueFor(value: string): number {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return hash % 360;
}

function actorLabel(actorType: string, actorId: string | null): string {
  const labels: Record<string, string> = {
    admin: "مدیر",
    member: "عضو",
    system: "سامانه",
    anonymous: "ناشناس",
  };
  const base = labels[actorType] ?? actorType;
  return actorId ? `${base} (${actorId.slice(0, 8)})` : base;
}

function detailText(detail: unknown): string {
  if (detail === null || detail === undefined) return "";
  if (typeof detail === "string") return detail;
  if (typeof detail !== "object") return String(detail);
  const record = detail as Record<string, unknown>;
  for (const key of ["message", "reason", "note", "name", "to", "field"]) {
    if (typeof record[key] === "string") return String(record[key]);
  }
  try {
    const text = JSON.stringify(detail);
    return text.length > 180 ? `${text.slice(0, 177)}…` : text;
  } catch {
    return "";
  }
}

export function mapMember(record: MemberRecord): Member {
  return {
    id: record.id,
    name: record.name,
    role: record.role,
    status: record.status,
    joinedAt: record.joinedAt,
    lastActive: record.lastActiveAt ?? record.joinedAt,
    online: false,
    hue: hueFor(record.id),
    note: record.note ?? undefined,
  };
}

export function mapDevice(record: DeviceRecord): Device {
  return {
    id: record.id,
    memberId: record.memberId,
    name: record.name,
    os: record.os ?? "نامشخص",
    model: record.model ?? "نامشخص",
    registeredAt: record.registeredAt,
    lastActive: record.lastActiveAt ?? record.registeredAt,
    status: record.status,
    sessions: record.activeSessions,
  };
}

export function mapInvite(record: InvitationRecord): Invite {
  const status =
    record.status === "revoked" ? "cancelled" : record.status === "exhausted" ? "exhausted" : record.status;
  return {
    id: record.id,
    token: "",
    mode: "code",
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
    uses: record.uses,
    maxUses: record.maxUses,
    status,
    createdBy: record.createdBy ?? record.targetEmail ?? "—",
  };
}

function mapConversation(record: ConversationRecord): Conversation {
  return {
    id: record.id,
    title: record.title,
    kind: record.kind,
    memberIds: record.members.map((member) => member.id),
    lastMessage: "",
    lastAt: record.lastMessageAt ?? record.updatedAt,
    messageCount: record.messageCount,
    encryption: record.encryptionMode,
    unread: 0,
    attachments: 0,
  };
}

function mapMessage(record: MessageRecord): Message {
  return {
    id: record.id,
    conversationId: record.conversationId,
    senderId: record.senderMemberId,
    at: record.createdAt,
    kind: record.kind,
    text: "محتوای رمزنگاری‌شده؛ برای خواندن پیام از اپ کلاینت عضو استفاده کنید.",
    encryption: record.encryptionMode,
  };
}

function fileKind(mimeType: string): MediaFile["kind"] {
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.startsWith("video/")) return "video";
  if (mimeType.startsWith("audio/")) return "audio";
  if (/(zip|rar|7z|tar|gzip)/.test(mimeType)) return "archive";
  return "document";
}

function fileStatus(status: AttachmentRecord["status"]): FileStatus {
  if (status === "pending") return "pending";
  if (status === "deleted") return "deleted";
  return status;
}

export function mapAttachment(record: AttachmentRecord, defaultProviderId: string): MediaFile {
  return {
    id: record.id,
    name: record.name,
    kind: fileKind(record.mimeType),
    bytes: record.sizeBytes,
    uploadedAt: record.createdAt,
    senderId: record.uploadedByMemberId,
    conversationId: record.conversationId,
    providerId: defaultProviderId,
    encryption: record.encryptionMode,
    status: fileStatus(record.status),
  };
}

export function mapProvider(record: ProviderRecord, summary: MonitoringSummary | null): Provider {
  const storage = summary?.storage as
    | { providerId?: string; usageBytes?: number; limitBytes?: number }
    | undefined;
  const quota =
    storage && storage.providerId === record.id && typeof storage.limitBytes === "number"
      ? { usedBytes: Number(storage.usageBytes ?? 0), totalBytes: Number(storage.limitBytes) }
      : null;
  return {
    id: record.id,
    name: record.name,
    kind: record.kind,
    status: record.status,
    isDefault: record.isDefault,
    path: record.path,
    lastCheck: record.lastCheckAt ?? "",
    quota,
    error: record.error,
    note: record.capabilities.supported ? "" : "این ارائه‌دهنده در این نسخه پشتیبانی نمی‌شود.",
  };
}

export function mapBackupJob(job: BackupList["jobs"][number]): Backup {
  const started = new Date(job.startedAt).getTime();
  const finished = job.finishedAt ? new Date(job.finishedAt).getTime() : null;
  return {
    id: job.id,
    mode: job.mode,
    createdAt: job.startedAt,
    destinationId: job.destinationProviderId ?? "",
    sizeBytes: job.sizeBytes ?? 0,
    status: job.status,
    durationSeconds: finished ? Math.max(0, Math.round((finished - started) / 1000)) : 0,
    includesKeys: false,
    checksumOk: job.versions.length > 0 ? job.versions.every((version) => version.verifiedAt !== null) : null,
    scope: job.scope,
  };
}

function mapAudit(record: AuditRecord): LogEvent {
  return {
    id: record.id,
    at: record.at,
    actor: actorLabel(record.actorType, record.actorId),
    type: record.action,
    target: [record.targetType, record.targetId].filter(Boolean).join(" ") || "—",
    result: record.result,
    severity: record.severity,
    detail: detailText(record.detail) || record.action,
  };
}

function mapSystemEvent(record: SystemEventRecord): LogEvent {
  const severity: LogSeverity =
    record.severity === "critical" || record.severity === "warning" ? record.severity : "info";
  return {
    id: `system-${record.id}`,
    at: record.createdAt,
    actor: "سامانه",
    type: record.type,
    target: "—",
    result: severity === "info" ? "success" : "failure",
    severity,
    detail: detailText(record.detail) || record.type,
  };
}

function mapApiError(record: ApiErrorRecord): LogEvent {
  return {
    id: `error-${record.id}`,
    at: record.at,
    actor: "API",
    type: `api.error.${record.status}`,
    target: `${record.method} ${record.path}`,
    result: "failure",
    severity: record.status >= 500 ? "critical" : "warning",
    detail: record.detail ?? record.code,
  };
}

function mapAlert(record: AlertRecord, generatedAt: string): LogEvent {
  return {
    id: `alert-${record.code}`,
    at: generatedAt,
    actor: "نظارت خودکار",
    type: `alert.${record.code}`,
    target: "—",
    result: "failure",
    severity: record.level === "critical" ? "critical" : record.level === "warning" ? "warning" : "info",
    detail: record.message,
  };
}

function mapSetting(record: SettingsResponse["items"][number]): SettingItem {
  const options = Array.isArray(record.options)
    ? record.options.map((option) =>
        typeof option === "string" ? { value: option, label: option } : option,
      )
    : undefined;
  return {
    id: record.key,
    group: record.group,
    title: record.title,
    description: record.description,
    control: record.control,
    value: record.value,
    options,
    unit: record.unit ?? undefined,
    sensitive: record.sensitive,
  };
}

function mapHealth(input: SnapshotInput): HealthService[] {
  const summary = input.summary;
  const databaseStatus = summary?.database.status === "ok" ? "healthy" : "degraded";
  const storageStatus =
    input.overview.defaultProvider?.status === "connected"
      ? "healthy"
      : input.overview.defaultProvider
        ? "degraded"
        : "down";
  const errors = summary?.errors.lastHour ?? 0;
  const lastBackup = input.backups.jobs[0];
  const services: HealthService[] = [
    {
      id: "database",
      name: "پایگاه داده D1",
      status: databaseStatus,
      latencyMs: null,
      uptimePercent: null,
      lastCheck: summary?.generatedAt ?? input.me.session.lastActiveAt,
      detail: databaseStatus === "healthy" ? "پایگاه داده در دسترس است." : "وضعیت پایگاه داده نامشخص است.",
    },
    {
      id: "storage",
      name: input.overview.defaultProvider?.name ?? "ارائه‌دهنده ذخیره‌سازی",
      status: storageStatus,
      latencyMs: null,
      uptimePercent: null,
      lastCheck: input.overview.defaultProvider?.lastCheckAt ?? summary?.generatedAt ?? "",
      detail:
        input.overview.defaultProvider?.error ??
        (input.overview.defaultProvider?.status === "connected"
          ? "ارائه‌دهنده پیش‌فرض متصل است."
          : "ارائه‌دهنده پیش‌فرض متصل نیست."),
    },
    {
      id: "api",
      name: "خطاهای API (یک ساعت)",
      status: errors > 0 ? "degraded" : "healthy",
      latencyMs: null,
      uptimePercent: null,
      lastCheck: summary?.generatedAt ?? "",
      detail: errors > 0 ? `${errors} خطا در یک ساعت گذشته ثبت شد.` : "خطای API در یک ساعت گذشته ثبت نشده است.",
    },
  ];
  if (lastBackup) {
    services.push({
      id: "backup",
      name: "پشتیبان‌گیری",
      status: lastBackup.status === "failed" ? "degraded" : "healthy",
      latencyMs: null,
      uptimePercent: null,
      lastCheck: lastBackup.finishedAt ?? lastBackup.startedAt,
      detail: lastBackup.error ?? "آخرین اجرای پشتیبان‌گیری ثبت شد.",
    });
  }
  return services;
}

function mapAdminProfile(input: SnapshotInput): AdminProfile {
  return {
    name: input.profile.displayName || input.me.user.displayName,
    role: input.profile.memberRole ?? "admin",
    email: input.profile.email || input.me.user.email,
    memberId: input.profile.memberId ?? "",
    createdAt: input.profile.createdAt ?? input.me.admin?.createdAt ?? "",
    lastLogin: input.profile.lastLoginAt ?? "",
    mfaEnabled: false,
  };
}

export function buildState(input: SnapshotInput): AppState {
  const settingItems = input.settings.items
    .filter((setting) => setting.key !== "encryption.mode")
    .map(mapSetting);
  const modeSetting = input.settings.items.find((setting) => setting.key === "encryption.mode");
  const encryptionMode = modeSetting?.value === "e2ee" ? "e2ee" : "managed";
  const history: EncryptionChange[] = input.encryptionHistory.map((entry) => ({
    id: entry.id,
    at: entry.at,
    from: entry.from === "e2ee" ? "e2ee" : "managed",
    to: entry.to === "e2ee" ? "e2ee" : "managed",
    actor: entry.actorUserId ?? "مدیر",
    note: "تغییر ثبت‌شده در تاریخچه تنظیمات",
  }));
  const defaultProviderId =
    input.overview.defaultProvider?.id ?? input.overview.providers[0]?.id ?? "";
  const activeKey = input.keys.find((key) => key.status === "active") ?? input.keys[0];
  const events = [
    ...input.alerts.map((alert) => mapAlert(alert, input.summary?.generatedAt ?? new Date().toISOString())),
    ...input.audit.map(mapAudit),
    ...input.systemEvents.map(mapSystemEvent),
    ...input.apiErrors.map(mapApiError),
  ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());

  return {
    members: input.members.map(mapMember),
    devices: input.devices.map(mapDevice),
    invites: input.invitations.map(mapInvite),
    conversations: input.conversations.map(mapConversation),
    messages: input.messages.map(mapMessage),
    files: input.attachments.map((attachment) => mapAttachment(attachment, defaultProviderId)),
    providers: input.overview.providers.map((provider) => mapProvider(provider, input.summary)),
    backups: input.backups.jobs.map(mapBackupJob),
    events,
    settings: settingItems,
    admin: mapAdminProfile(input),
    sessions: input.sessions.map((session) => ({
      id: session.id,
      device: session.deviceLabel,
      location: "نامشخص",
      ip: session.ip ?? "نامشخص",
      createdAt: session.createdAt,
      lastActive: session.lastActiveAt,
      current: session.current,
    })),
    loginHistory: input.loginHistory.map((record) => ({
      id: record.id,
      at: record.at,
      device: record.userAgent ? record.userAgent.slice(0, 48) : "نامشخص",
      ip: record.ip ?? "نامشخص",
      result: record.result === "success" ? "success" : "failed",
      note: record.note ?? "",
    })),
    adminAccess: input.accessLogs.map((record) => ({
      id: record.id,
      at: record.at,
      conversationId: record.conversationId,
      reason: record.reason,
    })),
    encryption: {
      mode: encryptionMode,
      updatedAt: modeSetting?.updatedAt ?? "",
      history,
    },
    key: {
      version: activeKey?.version ?? 0,
      createdAt: activeKey?.createdAt ?? "",
      status: "ready",
      backups: 0,
      lastVerified: activeKey?.createdAt ?? "",
    },
    health: mapHealth(input),
    incidents: [],
    storageTrend: [],
    messageTrend: [],
  };
}

export function emptyState(identityName: string, identityEmail: string): AppState {
  return {
    members: [],
    devices: [],
    invites: [],
    conversations: [],
    messages: [],
    files: [],
    providers: [],
    backups: [],
    events: [],
    settings: [],
    admin: {
      name: identityName,
      role: "admin",
      email: identityEmail,
      memberId: "",
      createdAt: "",
      lastLogin: "",
      mfaEnabled: false,
    },
    sessions: [],
    loginHistory: [],
    adminAccess: [],
    encryption: { mode: "managed", updatedAt: "", history: [] },
    key: { version: 0, createdAt: "", status: "ready", backups: 0, lastVerified: "" },
    health: [],
    incidents: [],
    storageTrend: [],
    messageTrend: [],
  };
}

export type { Provider as ProviderView };
export type { FileStatus };