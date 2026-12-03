import type { PageKey } from "../state/types";

export interface NavItem {
  key: PageKey;
  label: string;
  icon: string;
}

export interface NavGroup {
  title: string;
  items: NavItem[];
}

export const navGroups: NavGroup[] = [
  {
    title: "نمای کلی",
    items: [{ key: "dashboard", label: "داشبورد", icon: "dashboard" }],
  },
  {
    title: "خانواده",
    items: [
      { key: "members", label: "اعضای خانواده", icon: "users" },
      { key: "devices", label: "دستگاه‌ها و اتصال‌ها", icon: "devices" },
      { key: "conversations", label: "مکالمات و پیام‌ها", icon: "chat" },
      { key: "files", label: "فایل‌ها و رسانه‌ها", icon: "files" },
    ],
  },
  {
    title: "زیرساخت",
    items: [
      { key: "providers", label: "فضای ذخیره‌سازی", icon: "cloud" },
      { key: "backup", label: "پشتیبان‌گیری و بازیابی", icon: "backup" },
      { key: "monitoring", label: "نظارت و سلامت سامانه", icon: "activity" },
    ],
  },
  {
    title: "سیستم",
    items: [
      { key: "settings", label: "سیاست‌ها و تنظیمات", icon: "sliders" },
      { key: "logs", label: "گزارش فعالیت‌ها", icon: "list" },
      { key: "security", label: "امنیت و دسترسی", icon: "shield" },
    ],
  },
  {
    title: "حساب",
    items: [{ key: "profile", label: "پروفایل مدیر", icon: "user" }],
  },
];

export const pageTitles: Record<PageKey, string> = {
  dashboard: "داشبورد",
  members: "اعضای خانواده",
  devices: "دستگاه‌ها و اتصال‌ها",
  conversations: "مکالمات و پیام‌ها",
  files: "فایل‌ها و رسانه‌ها",
  providers: "ارائه‌دهندگان فضای ذخیره‌سازی",
  backup: "پشتیبان‌گیری و بازیابی",
  settings: "سیاست‌ها و تنظیمات",
  monitoring: "نظارت و سلامت سامانه",
  logs: "گزارش فعالیت‌ها و خطاها",
  security: "امنیت و دسترسی",
  profile: "پروفایل مدیر",
};

export const roleLabels: Record<string, string> = {
  owner: "مالک",
  admin: "مدیر",
  member: "عضو",
  restricted: "محدود",
};

export const memberStatusLabels: Record<string, string> = {
  active: "فعال",
  invited: "دعوت‌شده",
  suspended: "غیرفعال",
};

export const deviceStatusLabels: Record<string, string> = {
  active: "فعال",
  revoked: "لغو دسترسی",
};

export const inviteStatusLabels: Record<string, string> = {
  active: "فعال",
  expired: "منقضی",
  exhausted: "مصرف‌شده",
  cancelled: "لغوشده",
};

export const providerStatusLabels: Record<string, string> = {
  connected: "متصل",
  disconnected: "قطع",
  error: "خطا",
  unsupported: "پشتیبانی نمی‌شود",
};

export const providerKindLabels: Record<string, string> = {
  googleDrive: "Google Drive",
  r2: "Cloudflare R2",
  sftp: "SFTP",
  s3: "S3 Compatible",
};

export const encryptionLabels: Record<string, string> = {
  managed: "مدیریت‌شده",
  e2ee: "سرتاسری (E2EE)",
};

export const fileKindLabels: Record<string, string> = {
  image: "تصویر",
  video: "ویدئو",
  audio: "صدا",
  document: "سند",
  archive: "بایگانی",
};

export const fileStatusLabels: Record<string, string> = {
  pending: "در انتظار ذخیره‌سازی",
  stored: "ذخیره‌شده",
  archived: "آرشیو",
  orphan: "بدون مکالمه",
  deleted: "حذف‌شده",
};

export const backupStatusLabels: Record<string, string> = {
  success: "موفق",
  failed: "ناموفق",
  running: "در حال اجرا",
};

export const logResultLabels: Record<string, string> = {
  success: "موفق",
  failure: "ناموفق",
  denied: "رد دسترسی",
};

export const logSeverityLabels: Record<string, string> = {
  info: "اطلاع",
  warning: "هشدار",
  critical: "بحرانی",
};

export const healthStatusLabels: Record<string, string> = {
  healthy: "سالم",
  degraded: "ناقص",
  down: "قطع",
};

export const eventTypeLabels: Record<string, string> = {
  "admin.login": "ورود مدیر",
  "member.login": "ورود عضو",
  "device.register": "ثبت دستگاه",
  "device.revoke": "لغو دستگاه",
  "invite.create": "ایجاد دعوت",
  "settings.change": "تغییر تنظیمات",
  "encryption.change": "تغییر رمزنگاری",
  "admin.content.view": "مشاهده محتوای مکالمه",
  "file.download": "دانلود فایل",
  "file.upload": "بارگذاری فایل",
  "file.delete": "حذف فایل",
  "backup.run": "اجرای پشتیبان",
  "backup.restore": "بازیابی",
  "provider.change": "تغییر ارائه‌دهنده",
  "api.error": "خطای API",
  "security.alert": "رخداد امنیتی",
};

export const copy = {
  appName: "کینووا",
  tagline: "پیام‌رسان خصوصی خانواده",
  adminPanel: "پنل مدیریت",
  prototype: "نمونهٔ رابط کاربری — داده‌ها آزمایشی هستند",
  searchPlaceholder: "جستجو…",
  all: "همه",
  save: "ذخیره تغییرات",
  cancel: "انصراف",
  confirm: "تأیید",
  close: "بستن",
  back: "بازگشت",
  more: "جزئیات",
  empty: "موردی برای نمایش نیست",
  loading: "در حال بارگذاری…",
  notifications: "اعلان‌ها",
  noNotifications: "اعلان جدیدی ندارید.",
  systemHealthy: "سامانه سالم",
  managerRole: "مدیر ارشد خانواده",
  memberRoleNote: "هویت مدیریتی جدا از نقش خانوادگی شماست",
  theme: "پوسته",
  themeDark: "تاریک",
  themeLight: "روشن",
  profile: "پروفایل مدیر",
  securityLink: "امنیت",
  prototypeNotice:
    "این پنل با API نصب شما کار می‌کند. وضعیت اتصال، محیط و محدودیت قابلیت‌ها در نوار بالای صفحه نمایش داده می‌شود؛ قابلیت‌های پشتیبانی‌نشده به‌صورت صریح اعلام می‌شوند.",
  dataContract: "قرارداد API",
};
