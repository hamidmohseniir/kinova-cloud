import type { StorageQuota } from "./types.js";

export type QuotaWarningLevel = "ok" | "warning" | "critical" | "full";

export interface QuotaSummary {
  limitBytes: number | null;
  usageBytes: number;
  remainingBytes: number | null;
  usedPercent: number | null;
  warningLevel: QuotaWarningLevel;
}

export interface QuotaThresholds {
  warnPercent?: number;
  criticalPercent?: number;
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 85;
  return Math.min(100, Math.max(1, Math.round(value)));
}

export function summarizeQuota(quota: StorageQuota, thresholds: QuotaThresholds = {}): QuotaSummary {
  const warn = clampPercent(thresholds.warnPercent ?? 85);
  const critical = Math.max(warn, clampPercent(thresholds.criticalPercent ?? 95));
  const limitBytes = quota.limitBytes;
  const usageBytes = quota.usageBytes;
  const remainingBytes = limitBytes === null ? null : Math.max(0, limitBytes - usageBytes);
  const usedPercent =
    limitBytes === null || limitBytes <= 0
      ? null
      : Math.min(100, Math.round((usageBytes / limitBytes) * 1000) / 10);

  let warningLevel: QuotaWarningLevel = "ok";
  if (remainingBytes === 0) {
    warningLevel = "full";
  } else if (usedPercent !== null && usedPercent >= critical) {
    warningLevel = "critical";
  } else if (usedPercent !== null && usedPercent >= warn) {
    warningLevel = "warning";
  }

  return { limitBytes, usageBytes, remainingBytes, usedPercent, warningLevel };
}
