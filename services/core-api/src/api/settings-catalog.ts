import { batch, queryAll, statement, execute } from "./db.js";
import { ApiError } from "./http.js";
import type { EncryptionMode } from "./types.js";

export type SettingControl = "toggle" | "select" | "number" | "text";

export interface SettingDefinition {
  key: string;
  group: string;
  title: string;
  description: string;
  control: SettingControl;
  defaultValue: string | number | boolean;
  options?: string[];
  min?: number;
  max?: number;
  unit?: string;
  sensitive?: boolean;
}

export const SETTINGS_CATALOG: SettingDefinition[] = [
  {
    key: "general.appName",
    group: "general",
    title: "Family name",
    description: "Display name used in the family workspace.",
    control: "text",
    defaultValue: "Kinova Family",
  },
  {
    key: "general.timezone",
    group: "general",
    title: "Timezone",
    description: "IANA timezone used for schedules and reports.",
    control: "text",
    defaultValue: "Asia/Tehran",
  },
  {
    key: "membership.inviteTtlHours",
    group: "membership",
    title: "Invitation lifetime (hours)",
    description: "Default expiry applied to new invitations.",
    control: "number",
    defaultValue: 24,
    min: 1,
    max: 720,
    unit: "hours",
  },
  {
    key: "membership.maxUses",
    group: "membership",
    title: "Default invitation uses",
    description: "Default maximum number of devices per invitation.",
    control: "number",
    defaultValue: 1,
    min: 1,
    max: 50,
  },
  {
    key: "devices.maxPerMember",
    group: "devices",
    title: "Devices per member",
    description: "Maximum active registered devices for each family member.",
    control: "number",
    defaultValue: 5,
    min: 1,
    max: 20,
  },
  {
    key: "devices.sessionTtlDays",
    group: "devices",
    title: "Session lifetime (days)",
    description: "Refresh token lifetime before members must sign in again.",
    control: "number",
    defaultValue: 30,
    min: 1,
    max: 365,
    unit: "days",
  },
  {
    key: "security.reauthTtlMinutes",
    group: "security",
    title: "Re-authentication window (minutes)",
    description: "How long a re-authentication token stays valid for sensitive operations.",
    control: "number",
    defaultValue: 5,
    min: 1,
    max: 30,
    unit: "minutes",
  },
  {
    key: "security.failedLoginLimit",
    group: "security",
    title: "Failed login limit",
    description: "Failed attempts per account and IP within 15 minutes before rate limiting.",
    control: "number",
    defaultValue: 8,
    min: 3,
    max: 20,
    sensitive: true,
  },
  {
    key: "encryption.mode",
    group: "encryption",
    title: "Encryption mode",
    description:
      "Managed encryption allows audited administrator access; E2EE keeps content unreadable by the server and admins.",
    control: "select",
    defaultValue: "managed",
    options: ["managed", "e2ee"],
    sensitive: true,
  },
  {
    key: "messaging.maxMessageBytes",
    group: "messaging",
    title: "Maximum message size (bytes)",
    description: "Upper bound for a single encrypted message payload.",
    control: "number",
    defaultValue: 65536,
    min: 1024,
    max: 1_048_576,
    unit: "bytes",
  },
  {
    key: "messaging.receipts",
    group: "messaging",
    title: "Delivery and read receipts",
    description: "Allow devices to record delivered and read receipts.",
    control: "toggle",
    defaultValue: true,
  },
  {
    key: "files.maxUploadMb",
    group: "files",
    title: "Maximum upload size (MB)",
    description: "Largest single attachment accepted by the API.",
    control: "number",
    defaultValue: 250,
    min: 1,
    max: 2048,
    unit: "MB",
  },
  {
    key: "files.retentionDays",
    group: "files",
    title: "File retention (days)",
    description: "Files older than this are eligible for retention cleanup. 0 disables cleanup.",
    control: "number",
    defaultValue: 0,
    min: 0,
    max: 3650,
    unit: "days",
    sensitive: true,
  },
  {
    key: "backup.keepCopies",
    group: "backup",
    title: "Backup copies kept",
    description: "Number of backup versions retained before the oldest is removed.",
    control: "number",
    defaultValue: 7,
    min: 1,
    max: 90,
  },
  {
    key: "backup.includeKeyRecords",
    group: "backup",
    title: "Include key recovery records",
    description:
      "Include public admin key metadata and recovery records. Private keys are never exported.",
    control: "toggle",
    defaultValue: true,
    sensitive: true,
  },
  {
    key: "retention.auditDays",
    group: "retention",
    title: "Audit retention (days)",
    description: "How long audit entries are kept before manual archival.",
    control: "number",
    defaultValue: 365,
    min: 30,
    max: 3650,
    unit: "days",
  },
  {
    key: "cleanup.orphanAgeHours",
    group: "cleanup",
    title: "Orphan grace period (hours)",
    description: "Pending uploads older than this are treated as orphans.",
    control: "number",
    defaultValue: 24,
    min: 1,
    max: 720,
    unit: "hours",
  },
  {
    key: "transfer.chunkSizeMb",
    group: "transfer",
    title: "Transfer chunk size (MB)",
    description: "Chunk size advertised to clients for resumable encrypted transfers.",
    control: "number",
    defaultValue: 8,
    min: 1,
    max: 64,
    unit: "MB",
  },
  {
    key: "notifications.auditDigest",
    group: "notifications",
    title: "Audit digest",
    description:
      "Intended for a future email digest. No mail transport is deployed, so enabling it has no effect yet.",
    control: "toggle",
    defaultValue: false,
  },
  {
    key: "quota.perMemberGb",
    group: "quota",
    title: "Storage quota per member (GB)",
    description: "Advisory quota used in capacity reporting.",
    control: "number",
    defaultValue: 3,
    min: 1,
    max: 100,
    unit: "GB",
  },
  {
    key: "quota.warnPercent",
    group: "quota",
    title: "Storage warning threshold (%)",
    description: "Usage percentage that raises a warning in monitoring.",
    control: "number",
    defaultValue: 85,
    min: 50,
    max: 99,
    unit: "%",
  },
  {
    key: "monitoring.probeIntervalMinutes",
    group: "monitoring",
    title: "Provider probe interval (minutes)",
    description: "How often provider connectivity may be probed by scheduled checks.",
    control: "number",
    defaultValue: 15,
    min: 1,
    max: 1440,
    unit: "minutes",
  },
  {
    key: "audit.exportMaxRows",
    group: "monitoring",
    title: "Audit export limit",
    description: "Maximum number of audit rows returned in a single CSV export.",
    control: "number",
    defaultValue: 10000,
    min: 100,
    max: 100000,
  },
];

const CATALOG_BY_KEY = new Map(SETTINGS_CATALOG.map((entry) => [entry.key, entry]));

export function settingDefinition(key: string): SettingDefinition | null {
  return CATALOG_BY_KEY.get(key) ?? null;
}

export interface SettingValueRow {
  key: string;
  value_json: string;
  group_name: string;
  sensitive: number;
  updated_at: string;
}

export async function ensureSettingsSeeded(db: D1Database, now: () => Date): Promise<void> {
  const existing = await queryAll<{ key: string }>(db, "SELECT key FROM system_settings");
  const known = new Set(existing.map((row) => row.key));
  const timestamp = now().toISOString();
  const missing = SETTINGS_CATALOG.filter((entry) => !known.has(entry.key));
  if (missing.length === 0) return;
  await batch(
    db,
    missing.map((entry) =>
      statement(
        db,
        `INSERT OR IGNORE INTO system_settings (key, value_json, group_name, sensitive, updated_at, updated_by_user_id)
         VALUES (?, ?, ?, ?, ?, NULL)`,
        entry.key,
        JSON.stringify(entry.defaultValue),
        entry.group,
        entry.sensitive ? 1 : 0,
        timestamp,
      ),
    ),
  );
}

export async function readSetting(
  db: D1Database,
  key: string,
): Promise<string | number | boolean> {
  const row = await queryAll<SettingValueRow>(
    db,
    "SELECT key, value_json, group_name, sensitive, updated_at FROM system_settings WHERE key = ?",
    key,
  );
  const value = row[0]?.value_json;
  const definition = settingDefinition(key);
  if (value === undefined) {
    if (!definition) {
      throw new ApiError(500, "settings_error", "Unknown setting.");
    }
    return definition.defaultValue;
  }
  try {
    return JSON.parse(value) as string | number | boolean;
  } catch {
    return definition?.defaultValue ?? "";
  }
}

export async function readEncryptionMode(db: D1Database): Promise<EncryptionMode> {
  const value = await readSetting(db, "encryption.mode");
  return value === "e2ee" ? "e2ee" : "managed";
}

export function validateSettingValue(
  definition: SettingDefinition,
  value: unknown,
): string | number | boolean {
  if (definition.control === "toggle") {
    if (typeof value !== "boolean") {
      throw new ApiError(400, "validation_error", `Setting "${definition.key}" must be a boolean.`);
    }
    return value;
  }
  if (definition.control === "number") {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new ApiError(400, "validation_error", `Setting "${definition.key}" must be a number.`);
    }
    if (definition.min !== undefined && value < definition.min) {
      throw new ApiError(
        400,
        "validation_error",
        `Setting "${definition.key}" must be at least ${definition.min}.`,
      );
    }
    if (definition.max !== undefined && value > definition.max) {
      throw new ApiError(
        400,
        "validation_error",
        `Setting "${definition.key}" must be at most ${definition.max}.`,
      );
    }
    return value;
  }
  if (typeof value !== "string") {
    throw new ApiError(400, "validation_error", `Setting "${definition.key}" must be a string.`);
  }
  if (definition.options && !definition.options.includes(value)) {
    throw new ApiError(
      400,
      "validation_error",
      `Setting "${definition.key}" must be one of: ${definition.options.join(", ")}.`,
    );
  }
  if (definition.control === "text" && value.length > 200) {
    throw new ApiError(400, "validation_error", `Setting "${definition.key}" is too long.`);
  }
  return value;
}

export async function writeSetting(
  db: D1Database,
  key: string,
  valueJson: string,
  userId: string | null,
  now: () => Date,
): Promise<void> {
  const definition = settingDefinition(key);
  if (!definition) throw new ApiError(400, "unknown_setting", `Unknown setting "${key}".`);
  await execute(
    db,
    `UPDATE system_settings SET value_json = ?, updated_at = ?, updated_by_user_id = ? WHERE key = ?`,
    valueJson,
    now().toISOString(),
    userId,
    key,
  );
}
