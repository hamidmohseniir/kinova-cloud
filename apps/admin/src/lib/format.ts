const persianDate = new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
  year: "numeric",
  month: "long",
  day: "numeric",
});

const persianTime = new Intl.DateTimeFormat("fa-IR", {
  hour: "2-digit",
  minute: "2-digit",
});

const persianNumber = new Intl.NumberFormat("fa-IR");

export function formatNumber(value: number): string {
  return persianNumber.format(value);
}

export function formatPercent(value: number, digits = 0): string {
  return `${value.toLocaleString("fa-IR", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}٪`;
}

export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return persianDate.format(date);
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return `${persianDate.format(date)}، ${persianTime.format(date)}`;
}

export function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return persianTime.format(date);
}

const BYTE_UNITS = ["بایت", "کیلوبایت", "مگابایت", "گیگابایت", "ترابایت"];

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "۰ بایت";
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), BYTE_UNITS.length - 1);
  const value = bytes / 1024 ** exponent;
  const digits = value >= 100 || exponent === 0 ? 0 : 1;
  return `${value.toLocaleString("fa-IR", { maximumFractionDigits: digits })} ${BYTE_UNITS[exponent]}`;
}

export function timeAgo(iso: string, now: number = Date.now()): string {
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return "—";
  const diffMinutes = Math.max(1, Math.round((now - time) / 60_000));
  if (diffMinutes < 2) return "همین حالا";
  if (diffMinutes < 60) return `${formatNumber(diffMinutes)} دقیقه پیش`;
  const hours = Math.round(diffMinutes / 60);
  if (hours < 24) return `${formatNumber(hours)} ساعت پیش`;
  const days = Math.round(hours / 24);
  if (days < 31) return `${formatNumber(days)} روز پیش`;
  const months = Math.round(days / 30);
  if (months < 12) return `${formatNumber(months)} ماه پیش`;
  return `${formatNumber(Math.round(months / 12))} سال پیش`;
}

export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${formatNumber(seconds)} ثانیه`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest > 0
    ? `${formatNumber(minutes)} دقیقه و ${formatNumber(rest)} ثانیه`
    : `${formatNumber(minutes)} دقیقه`;
}

export function formatCountdown(iso: string, now: number = Date.now()): string {
  const diff = new Date(iso).getTime() - now;
  if (Number.isNaN(diff)) return "—";
  if (diff <= 0) return "منقضی شده";
  const hours = Math.ceil(diff / 3_600_000);
  if (hours < 24) return `${formatNumber(hours)} ساعت`;
  return `${formatNumber(Math.ceil(hours / 24))} روز`;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  const first = parts[0]?.charAt(0) ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.charAt(0) ?? "") : "";
  return `${first}${last}`;
}
