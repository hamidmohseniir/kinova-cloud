export interface ApiSuccess<T> {
  success: true;
  data: T;
  meta?: Record<string, unknown>;
}

export interface ApiFailure {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export type ApiEnvelope<T> = ApiSuccess<T> | ApiFailure;

export interface SessionTokens {
  accessToken: string;
  refreshToken: string;
  deviceId?: string;
}

export interface LoginInput {
  email: string;
  password: string;
  deviceLabel: string;
}

export interface SessionPayload {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt?: string;
  refreshExpiresAt?: string;
}

export interface LoginResult {
  session: SessionPayload;
  user: { id: string; email: string; displayName: string };
}

export interface ApiModeInfo {
  mode: "mock" | "real";
  baseUrl: string | null;
}

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
}

export interface Paged<T> {
  items: T[];
  meta: PaginationMeta;
}

export interface MemberSummary {
  id: string;
  name: string;
  email: string;
  role: "owner" | "admin" | "member" | "restricted";
  status: "active" | "invited" | "suspended";
  joinedAt: string;
  lastActiveAt: string | null;
}

export interface DeviceSummary {
  id: string;
  memberId: string;
  name: string;
  os: string | null;
  model: string | null;
  status: "active" | "revoked";
  registeredAt: string;
  lastActiveAt: string | null;
}

export interface ConversationSummary {
  id: string;
  title: string;
  kind: "direct" | "group";
  encryptionMode: "managed" | "e2ee";
  status: "active" | "archived";
  messageCount: number;
  lastMessageAt: string | null;
  members: { id: string; name: string }[];
}

export interface AttachmentSummary {
  id: string;
  conversationId: string | null;
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: string;
  encryptionMode: "managed" | "e2ee";
  status: string;
  createdAt: string;
}

export interface ProviderSummary {
  id: string;
  kind: "googleDrive" | "r2" | "sftp" | "s3";
  name: string;
  status: "connected" | "disconnected" | "error" | "unsupported";
  isDefault: boolean;
  capabilities: { test: boolean; quota: boolean; directUpload: boolean; supported: boolean };
}

export interface SettingItem {
  key: string;
  group: string;
  title: string;
  control: string;
  sensitive: boolean;
  value: string | number | boolean;
}

export interface BackupJob {
  id: string;
  status: "running" | "success" | "failed";
  startedAt: string;
  finishedAt: string | null;
  sizeBytes: number | null;
  checksum: string | null;
  error: string | null;
  scope: string[];
}

export interface AuditEntry {
  seq: number;
  id: string;
  at: string;
  action: string;
  result: "success" | "failure" | "denied";
  severity: "info" | "warning" | "critical";
  targetType: string | null;
  targetId: string | null;
  hash: string;
}

export interface MonitoringSummary {
  generatedAt: string;
  database: { status: string };
  members: { active: number; invited: number; suspended: number };
  devices: { active: number; revoked: number };
  messages: { total: number; managed: number; e2ee: number; last24h: number };
  storage: Record<string, unknown>;
}