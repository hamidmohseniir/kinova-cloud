export type EncryptionMode = "managed" | "e2ee";
export type MemberRole = "owner" | "admin" | "member" | "restricted";
export type MemberStatus = "active" | "invited" | "suspended";
export type DeviceStatus = "active" | "revoked";
export type ConversationKind = "direct" | "group";
export type MessageKind = "text" | "image" | "file" | "voice" | "system";
export type AttachmentStatus = "pending" | "stored" | "archived" | "orphan" | "deleted";
export type ProviderKind = "googleDrive" | "r2" | "sftp" | "s3";
export type ProviderStatus = "connected" | "disconnected" | "error" | "unsupported";
export type AuditResult = "success" | "failure" | "denied";
export type AuditSeverity = "info" | "warning" | "critical";

export function isEncryptionMode(value: unknown): value is EncryptionMode {
  return value === "managed" || value === "e2ee";
}

export function isMemberRole(value: unknown): value is MemberRole {
  return value === "owner" || value === "admin" || value === "member" || value === "restricted";
}

export function isMemberStatus(value: unknown): value is MemberStatus {
  return value === "active" || value === "invited" || value === "suspended";
}

export function isMessageKind(value: unknown): value is MessageKind {
  return (
    value === "text" || value === "image" || value === "file" || value === "voice" || value === "system"
  );
}
