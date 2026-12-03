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

/** In-memory session. The refresh token is never stored: it lives in an HttpOnly cookie. */
export interface SessionTokens {
  accessToken: string;
  deviceId?: string;
}

export interface LoginInput {
  email: string;
  password: string;
  deviceLabel: string;
}

export interface SessionPayload {
  accessToken: string;
  refreshToken?: string;
  accessExpiresAt?: string;
  refreshExpiresAt?: string;
}

export interface LoginResult {
  session: SessionPayload;
  user: { id: string; email: string; displayName: string };
}

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
  viewer?: unknown;
}

export interface Paged<T> {
  items: T[];
  meta: PaginationMeta;
}

export interface ListResponse<T> {
  items: T[];
}

export type MemberRole = "owner" | "admin" | "member" | "restricted";
export type MemberStatus = "active" | "invited" | "suspended";

export interface MemberRecord {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: MemberRole;
  status: MemberStatus;
  joinedAt: string;
  lastActiveAt: string | null;
  deviceCount: number;
  note?: string | null;
}

export interface DeviceRecord {
  id: string;
  memberId: string;
  memberName: string;
  name: string;
  os: string | null;
  model: string | null;
  keyAlg: string;
  registeredAt: string;
  lastActiveAt: string | null;
  status: "active" | "revoked";
  revokedAt: string | null;
  activeSessions: number;
}

export type InvitationStatus = "active" | "expired" | "exhausted" | "revoked";

export interface InvitationRecord {
  id: string;
  note: string | null;
  expiresAt: string;
  maxUses: number;
  uses: number;
  status: InvitationStatus;
  createdAt: string;
  targetUserId: string | null;
  createdBy?: string;
  targetEmail?: string | null;
}

export interface CreatedInvitation {
  id: string;
  token: string;
  code: string;
  expiresAt: string;
  maxUses: number;
  uses: number;
  status: "active";
  note: string | null;
  createdAt: string;
}

export interface CreateMemberResult {
  member: MemberRecord;
  invitation: CreatedInvitation;
}

export type EncryptionMode = "managed" | "e2ee";
export type MessageKind = "text" | "image" | "file" | "voice" | "system";

export interface ConversationRecord {
  id: string;
  title: string;
  kind: "direct" | "group";
  encryptionMode: EncryptionMode;
  status: "active" | "archived";
  createdByMemberId: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  lastMessageAt: string | null;
  members: { id: string; name: string }[];
}

export interface MessageRecord {
  id: string;
  conversationId: string;
  senderMemberId: string;
  senderName: string;
  senderDeviceId: string | null;
  kind: MessageKind;
  ciphertext: string;
  encryptionMode: EncryptionMode;
  keyVersion: number;
  createdAt: string;
}

export interface AttachmentRecord {
  id: string;
  messageId: string | null;
  conversationId: string | null;
  uploadedByMemberId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: string;
  encryptionMode: EncryptionMode;
  status: "pending" | "stored" | "archived" | "orphan" | "deleted";
  checksum: { value: string | null; source: string | null };
  createdAt: string;
  storedAt: string | null;
}

export type ProviderKind = "googleDrive" | "r2" | "sftp" | "s3";
export type ProviderStatus = "connected" | "disconnected" | "error" | "unsupported";

export interface ProviderRecord {
  id: string;
  kind: ProviderKind;
  name: string;
  status: ProviderStatus;
  isDefault: boolean;
  path: string;
  error: string | null;
  lastCheckAt: string | null;
  capabilities: { test: boolean; quota: boolean; directUpload: boolean; supported: boolean };
}

export interface StorageOverview {
  defaultProvider: ProviderRecord | null;
  providers: ProviderRecord[];
}

export interface ProviderActionResult {
  status: ProviderStatus;
  account?: string | null;
  quota?: {
    limitBytes: number | null;
    usageBytes: number | null;
    remainingBytes: number | null;
    usedPercent: number | null;
  } | null;
}

export type SettingControl = "toggle" | "select" | "number" | "text";

export interface SettingRecord {
  key: string;
  group: string;
  title: string;
  description: string;
  control: SettingControl;
  options: string[] | { value: string; label: string }[] | null;
  min: number | null;
  max: number | null;
  unit: string | null;
  sensitive: boolean;
  defaultValue: unknown;
  value: string | number | boolean;
  updatedAt: string;
  updatedByUserId: string | null;
}

export interface SettingsResponse {
  items: SettingRecord[];
  groups: { group: string; items: SettingRecord[] }[];
  catalogVersion: number;
}

export interface SettingHistoryEntry {
  id: string;
  key: string;
  from: unknown;
  to: unknown;
  actorUserId: string | null;
  at: string;
}

export interface BackupVersionRecord {
  id: string;
  version: number;
  storageKey: string;
  sizeBytes: number;
  checksum: string;
  createdAt: string;
  verifiedAt: string | null;
}

export interface BackupJobRecord {
  id: string;
  mode: "manual" | "scheduled";
  status: "running" | "success" | "failed";
  startedAt: string;
  finishedAt: string | null;
  destinationProviderId: string | null;
  sizeBytes: number | null;
  checksum: string | null;
  error: string | null;
  scope: string[];
  createdByUserId: string | null;
  versions: BackupVersionRecord[];
}

export interface BackupPolicy {
  scheduleCron: string | null;
  scope: string[];
  destinationProviderId: string | null;
  keepCopies: number;
  includeSettings: boolean;
  updatedAt: string;
  updatedByUserId: string;
}

export interface BackupList {
  backupKeyConfigured: boolean;
  scheduleRunner: false;
  jobs: BackupJobRecord[];
  policy: BackupPolicy | null;
}

export type AuditResult = "success" | "failure" | "denied";
export type AuditSeverity = "info" | "warning" | "critical";

export interface AuditRecord {
  seq: number;
  id: string;
  at: string;
  actorType: string;
  actorId: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  result: AuditResult;
  severity: AuditSeverity;
  detail: unknown;
  ip: string | null;
  prevHash: string | null;
  hash: string;
}

export interface AuditVerifyResult {
  checked: number;
  partial: boolean;
  valid: boolean;
  brokenAt: { seq: number; id: string; reason: string } | null;
  firstSeq: number | null;
  lastSeq: number | null;
}

export interface MonitoringSummary {
  generatedAt: string;
  database: { status: string };
  members: { active: number; invited: number; suspended: number };
  devices: { active: number; revoked: number };
  sessions: { active: number };
  conversations: { active: number };
  messages: { total: number; managed: number; e2ee: number; last24h: number };
  attachments: { stored: number; last24h: number; storedBytes: number };
  audit: { last24h: number };
  auth: { failedLoginsLast24h: number };
  errors: { last24h: number; lastHour: number };
  storage: Record<string, unknown>;
  providers: ProviderRecord[];
  lastBackup: {
    id: string;
    status: string;
    startedAt: string;
    finishedAt: string | null;
    error: string | null;
  } | null;
}

export interface AlertRecord {
  code: string;
  level: "info" | "warning" | "critical";
  message: string;
}

export interface SystemEventRecord {
  id: string;
  type: string;
  severity: AuditSeverity;
  detail: unknown;
  createdAt: string;
}

export interface ApiErrorRecord {
  id: string;
  at: string;
  method: string;
  path: string;
  status: number;
  code: string;
  detail: string | null;
}

export interface AdminAccessLogRecord {
  id: string;
  adminAccountId: string;
  conversationId: string;
  messageId: string | null;
  action: string;
  reason: string;
  deviceId: string | null;
  keyVersionId: string | null;
  at: string;
  ip: string | null;
}

export interface AdminProfileRecord {
  id: string;
  email: string;
  displayName: string;
  memberId: string | null;
  memberRole: MemberRole | null;
  createdAt: string | null;
  lastLoginAt: string | null;
  activeKeyVersions: number;
}

export interface AdminKeyRecord {
  id: string;
  adminAccountId: string;
  version: number;
  publicKey: string;
  alg: string;
  status: "active" | "retired";
  createdAt: string;
  retiredAt: string | null;
}

export interface CurrentUserResponse {
  user: { id: string; email: string; displayName: string };
  member: {
    id: string;
    role: MemberRole;
    status: MemberStatus;
    joinedAt: string;
    lastActiveAt: string | null;
    note: string | null;
  } | null;
  admin: { id: string; status: string; createdAt: string; lastLoginAt: string | null } | null;
  session: { id: string; deviceLabel: string; createdAt: string; lastActiveAt: string };
}

export interface SessionRecord {
  id: string;
  deviceLabel: string;
  ip: string | null;
  createdAt: string;
  lastActiveAt: string;
  accessExpiresAt: string;
  current: boolean;
}

export interface LoginHistoryRecord {
  id: string;
  at: string;
  ip: string | null;
  userAgent: string | null;
  result: string;
  note: string | null;
}

export interface ReauthResult {
  token: string;
  expiresAt: string;
}

export interface EncryptionModeResult {
  mode: EncryptionMode;
  changed: boolean;
  previousMode?: EncryptionMode;
}
