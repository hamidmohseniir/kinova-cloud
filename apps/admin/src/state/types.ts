export type Theme = "dark" | "light";

export type PageKey =
  | "dashboard"
  | "members"
  | "devices"
  | "conversations"
  | "files"
  | "providers"
  | "backup"
  | "settings"
  | "monitoring"
  | "logs"
  | "security"
  | "profile";

export type EncryptionMode = "managed" | "e2ee";

export type MemberRole = "owner" | "admin" | "member" | "restricted";
export type MemberStatus = "active" | "invited" | "suspended";

export interface Member {
  id: string;
  name: string;
  role: MemberRole;
  status: MemberStatus;
  joinedAt: string;
  lastActive: string;
  online: boolean;
  hue: number;
  note?: string;
}

export type DeviceStatus = "active" | "revoked";

export interface Device {
  id: string;
  memberId: string;
  name: string;
  os: string;
  model: string;
  registeredAt: string;
  lastActive: string;
  status: DeviceStatus;
  sessions: number;
}

export type InviteMode = "qr" | "code" | "link";
export type InviteStatus = "active" | "expired" | "exhausted" | "cancelled";

export interface Invite {
  id: string;
  token: string;
  code?: string;
  mode: InviteMode;
  createdAt: string;
  expiresAt: string;
  uses: number;
  maxUses: number;
  status: InviteStatus;
  createdBy: string;
}

export type ConversationKind = "direct" | "group";
export type ItemEncryption = "managed" | "e2ee";

export interface Conversation {
  id: string;
  title: string;
  kind: ConversationKind;
  memberIds: string[];
  lastMessage: string;
  lastAt: string;
  messageCount: number;
  encryption: ItemEncryption;
  unread: number;
  attachments: number;
}

export type MessageKind = "text" | "image" | "file" | "voice" | "system";

export interface Message {
  id: string;
  conversationId: string;
  senderId: string;
  at: string;
  kind: MessageKind;
  text: string;
  attachmentName?: string;
  encryption: ItemEncryption;
}

export type FileKind = "image" | "video" | "audio" | "document" | "archive";
export type FileStatus = "pending" | "stored" | "archived" | "orphan" | "deleted";

export interface MediaFile {
  id: string;
  name: string;
  kind: FileKind;
  bytes: number;
  uploadedAt: string;
  senderId: string;
  conversationId: string | null;
  providerId: string;
  encryption: ItemEncryption;
  status: FileStatus;
}

export type ProviderKind = "googleDrive" | "r2" | "sftp" | "s3";
export type ProviderStatus = "connected" | "disconnected" | "error" | "unsupported";

export interface Provider {
  id: string;
  name: string;
  kind: ProviderKind;
  status: ProviderStatus;
  isDefault: boolean;
  path: string;
  lastCheck: string;
  quota: { usedBytes: number; totalBytes: number } | null;
  error: string | null;
  note: string;
}

export type BackupStatus = "success" | "failed" | "running";

export interface Backup {
  id: string;
  mode: "manual" | "scheduled";
  createdAt: string;
  destinationId: string;
  sizeBytes: number;
  status: BackupStatus;
  durationSeconds: number;
  includesKeys: boolean;
  checksumOk: boolean | null;
  scope: string[];
}

export type LogSeverity = "info" | "warning" | "critical";
export type LogResult = "success" | "failure" | "denied";

export interface LogEvent {
  id: string;
  at: string;
  actor: string;
  type: string;
  target: string;
  result: LogResult;
  severity: LogSeverity;
  detail: string;
}

export type HealthStatus = "healthy" | "degraded" | "down";

export interface HealthService {
  id: string;
  name: string;
  status: HealthStatus;
  latencyMs: number | null;
  uptimePercent: number | null;
  lastCheck: string;
  detail: string;
}

export type SettingControl = "toggle" | "select" | "number" | "text";

export interface SettingItem {
  id: string;
  group: string;
  title: string;
  description: string;
  control: SettingControl;
  value: string | number | boolean;
  options?: { value: string; label: string }[];
  unit?: string;
  sensitive?: boolean;
}

export interface AdminSession {
  id: string;
  device: string;
  location: string;
  ip: string;
  createdAt: string;
  lastActive: string;
  current: boolean;
}

export interface LoginRecord {
  id: string;
  at: string;
  device: string;
  ip: string;
  result: "success" | "failed";
  note: string;
}

export interface AdminAccessReport {
  id: string;
  at: string;
  conversationId: string;
  reason: string;
}

export interface EncryptionChange {
  id: string;
  at: string;
  from: EncryptionMode;
  to: EncryptionMode;
  actor: string;
  note: string;
}

export interface AdminProfile {
  name: string;
  role: string;
  email: string;
  memberId: string;
  createdAt: string;
  lastLogin: string;
  mfaEnabled: boolean;
}

export interface AdminKey {
  version: number;
  createdAt: string;
  status: "ready" | "rotating";
  backups: number;
  lastVerified: string;
}

export interface CrashIncident {
  id: string;
  service: string;
  startedAt: string;
  resolvedAt: string | null;
  durationMinutes: number;
  summary: string;
}

export interface DashboardSeriesPoint {
  label: string;
  value: number;
}

export interface AppState {
  members: Member[];
  devices: Device[];
  invites: Invite[];
  conversations: Conversation[];
  messages: Message[];
  files: MediaFile[];
  providers: Provider[];
  backups: Backup[];
  events: LogEvent[];
  settings: SettingItem[];
  admin: AdminProfile;
  sessions: AdminSession[];
  loginHistory: LoginRecord[];
  adminAccess: AdminAccessReport[];
  encryption: { mode: EncryptionMode; updatedAt: string; history: EncryptionChange[] };
  key: AdminKey;
  health: HealthService[];
  incidents: CrashIncident[];
  storageTrend: DashboardSeriesPoint[];
  messageTrend: DashboardSeriesPoint[];
}
