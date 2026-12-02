import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createInitialState } from "../mock/data";
import type {
  AppState,
  Backup,
  DeviceStatus,
  EncryptionMode,
  FileStatus,
  Invite,
  InviteMode,
  LogResult,
  LogSeverity,
  MemberStatus,
  ProviderStatus,
  SettingItem,
} from "./types";

export type ToastTone = "success" | "error" | "warning" | "info";

export interface Toast {
  id: string;
  tone: ToastTone;
  title: string;
  description?: string;
}

interface StoreActions {
  setMemberStatus: (id: string, status: MemberStatus) => void;
  revokeDevice: (id: string) => void;
  restoreDevice: (id: string) => void;
  toggleDeviceTrust: (id: string) => void;
  createInvite: (input: { mode: InviteMode; maxUses: number; expiresInHours: number }) => Invite;
  cancelInvite: (id: string) => void;
  setEncryptionMode: (mode: EncryptionMode, note: string) => void;
  setDefaultProvider: (id: string) => void;
  setProviderStatus: (id: string, status: ProviderStatus, error?: string | null) => void;
  updateFile: (id: string, patch: { status?: FileStatus; providerId?: string }) => void;
  deleteFile: (id: string) => void;
  updateSetting: (id: string, value: SettingItem["value"]) => void;
  runBackup: () => void;
  verifyBackup: (id: string) => void;
  deleteBackup: (id: string) => void;
  recordRestore: (id: string) => void;
  recordAdminAccess: (conversationId: string, reason: string) => void;
  revokeSession: (id: string) => void;
  pushToast: (toast: Omit<Toast, "id">) => void;
  dismissToast: (id: string) => void;
}

interface StoreValue extends StoreActions {
  state: AppState;
  toasts: Toast[];
}

const StoreContext = createContext<StoreValue | null>(null);

const nowIso = () => new Date().toISOString();
let counter = 0;
const uid = (prefix: string) => `${prefix}-${Date.now()}-${(counter += 1)}`;

function inviteToken(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const part = (length: number) =>
    Array.from({ length }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
  return `${part(4)}-${part(4)}`;
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AppState>(createInitialState);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const pushToast = useCallback((toast: Omit<Toast, "id">) => {
    const id = uid("toast");
    setToasts((current) => [...current, { ...toast, id }]);
    const timer = setTimeout(() => {
      setToasts((current) => current.filter((entry) => entry.id !== id));
      toastTimers.current.delete(id);
    }, 4200);
    toastTimers.current.set(id, timer);
  }, []);

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimers.current.get(id);
    if (timer) clearTimeout(timer);
    toastTimers.current.delete(id);
    setToasts((current) => current.filter((entry) => entry.id !== id));
  }, []);

  const addEvent = useCallback(
    (
      prev: AppState,
      input: {
        actor: string;
        type: string;
        target: string;
        result?: LogResult;
        severity?: LogSeverity;
        detail: string;
      },
    ): AppState => ({
      ...prev,
      events: [
        {
          id: uid("evt"),
          at: nowIso(),
          actor: input.actor,
          type: input.type,
          target: input.target,
          result: input.result ?? "success",
          severity: input.severity ?? "info",
          detail: input.detail,
        },
        ...prev.events,
      ],
    }),
    [],
  );

  const setMemberStatus = useCallback(
    (id: string, status: MemberStatus) => {
      setState((prev) => {
        const member = prev.members.find((entry) => entry.id === id);
        if (!member) return prev;
        const next = {
          ...prev,
          members: prev.members.map((entry) => (entry.id === id ? { ...entry, status } : entry)),
        };
        const labels: Record<MemberStatus, string> = {
          active: "فعال‌سازی عضویت",
          invited: "بازگشت به وضعیت دعوت",
          suspended: "غیرفعال‌سازی عضویت",
        };
        return addEvent(next, {
          actor: prev.admin.name,
          type: "settings.change",
          target: member.name,
          severity: status === "suspended" ? "warning" : "info",
          detail: `${labels[status]} انجام شد. وضعیت جدید: ${status}.`,
        });
      });
    },
    [addEvent],
  );

  const revokeDevice = useCallback(
    (id: string) => {
      setState((prev) => {
        const device = prev.devices.find((entry) => entry.id === id);
        if (!device) return prev;
        const member = prev.members.find((entry) => entry.id === device.memberId);
        const next = {
          ...prev,
          devices: prev.devices.map((entry) =>
            entry.id === id ? { ...entry, status: "revoked" as DeviceStatus, sessions: 0 } : entry,
          ),
        };
        return addEvent(next, {
          actor: prev.admin.name,
          type: "device.revoke",
          target: `${device.name} (${member?.name ?? "نامشخص"})`,
          severity: "warning",
          detail: "دسترسی دستگاه لغو شد؛ توکن‌ها و نشست‌های فعال باطل شدند.",
        });
      });
    },
    [addEvent],
  );

  const restoreDevice = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        devices: prev.devices.map((entry) =>
          entry.id === id ? { ...entry, status: "active" as DeviceStatus, sessions: 1 } : entry,
        ),
      }));
    },
    [],
  );

  const toggleDeviceTrust = useCallback((id: string) => {
    setState((prev) => ({
      ...prev,
      devices: prev.devices.map((entry) =>
        entry.id === id ? { ...entry, trusted: !entry.trusted } : entry,
      ),
    }));
  }, []);

  const createInvite = useCallback<StoreActions["createInvite"]>(
    (input) => {
      const invite: Invite = {
        id: uid("inv"),
        token: inviteToken(),
        mode: input.mode,
        createdAt: nowIso(),
        expiresAt: new Date(Date.now() + input.expiresInHours * 3_600_000).toISOString(),
        uses: 0,
        maxUses: Math.max(1, input.maxUses),
        status: "active",
        createdBy: state.admin.memberId,
      };
      setState((prev) => {
        const next = { ...prev, invites: [invite, ...prev.invites] };
        return addEvent(next, {
          actor: prev.admin.name,
          type: "invite.create",
          target: `دعوت ${input.mode === "qr" ? "QR" : input.mode === "code" ? "کد دستی" : "لینک"}`,
          detail: `دعوت با اعتبار ${input.expiresInHours} ساعت و حداکثر ${invite.maxUses} استفاده ایجاد شد.`,
        });
      });
      return invite;
    },
    [addEvent, state.admin.memberId, state.admin.name],
  );

  const cancelInvite = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        invites: prev.invites.map((entry) =>
          entry.id === id ? { ...entry, status: "cancelled" as const } : entry,
        ),
      }));
    },
    [],
  );

  const setEncryptionMode = useCallback(
    (mode: EncryptionMode, note: string) => {
      setState((prev) => {
        if (prev.encryption.mode === mode) return prev;
        const next: AppState = {
          ...prev,
          encryption: {
            mode,
            updatedAt: nowIso(),
            history: [
              {
                id: uid("ec"),
                at: nowIso(),
                from: prev.encryption.mode,
                to: mode,
                actor: prev.admin.name,
                note: note.trim() || "بدون یادداشت",
              },
              ...prev.encryption.history,
            ],
          },
        };
        return addEvent(next, {
          actor: prev.admin.name,
          type: "encryption.change",
          target:
            mode === "e2ee" ? "رمزنگاری سرتاسری (E2EE)" : "رمزنگاری مدیریت‌شده با دسترسی مدیر",
          severity: "critical",
          detail: `حالت رمزنگاری از ${prev.encryption.mode} به ${mode} تغییر کرد. این تغییر فقط بر پیام‌ها و فایل‌های جدید اثر دارد.`,
        });
      });
    },
    [addEvent],
  );

  const setDefaultProvider = useCallback(
    (id: string) => {
      setState((prev) => {
        const provider = prev.providers.find((entry) => entry.id === id);
        if (!provider) return prev;
        const next: AppState = {
          ...prev,
          providers: prev.providers.map((entry) => ({ ...entry, isDefault: entry.id === id })),
        };
        return addEvent(next, {
          actor: prev.admin.name,
          type: "provider.change",
          target: provider.name,
          severity: "warning",
          detail: "ارائه‌دهنده پیش‌فرض فضای ذخیره‌سازی تغییر کرد.",
        });
      });
    },
    [addEvent],
  );

  const setProviderStatus = useCallback(
    (id: string, status: ProviderStatus, error: string | null = null) => {
      setState((prev) => ({
        ...prev,
        providers: prev.providers.map((entry) =>
          entry.id === id
            ? { ...entry, status, error, lastCheck: nowIso() }
            : entry,
        ),
      }));
    },
    [],
  );

  const updateFile = useCallback<StoreActions["updateFile"]>((id, patch) => {
    setState((prev) => ({
      ...prev,
      files: prev.files.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)),
    }));
  }, []);

  const deleteFile = useCallback(
    (id: string) => {
      setState((prev) => {
        const file = prev.files.find((entry) => entry.id === id);
        if (!file) return prev;
        const next = { ...prev, files: prev.files.filter((entry) => entry.id !== id) };
        return addEvent(next, {
          actor: prev.admin.name,
          type: "file.delete",
          target: file.name,
          severity: "warning",
          detail: "فایل از فضای ذخیره‌سازی حذف شد (شبیه‌سازی).",
        });
      });
    },
    [addEvent],
  );

  const updateSetting = useCallback(
    (id: string, value: SettingItem["value"]) => {
      setState((prev) => {
        const setting = prev.settings.find((entry) => entry.id === id);
        if (!setting) return prev;
        const next = {
          ...prev,
          settings: prev.settings.map((entry) => (entry.id === id ? { ...entry, value } : entry)),
        };
        return addEvent(next, {
          actor: prev.admin.name,
          type: "settings.change",
          target: setting.title,
          severity: setting.sensitive ? "warning" : "info",
          detail: `مقدار «${setting.title}» به ${String(value)} تغییر کرد.`,
        });
      });
    },
    [addEvent],
  );

  const runBackup = useCallback(() => {
    const backup: Backup = {
      id: uid("bkp"),
      mode: "manual",
      createdAt: nowIso(),
      destinationId: state.providers.find((entry) => entry.isDefault)?.id ?? "p1",
      sizeBytes: 0,
      status: "running",
      durationSeconds: 0,
      includesKeys:
        (state.settings.find((entry) => entry.id === "backup.includeKeys")?.value as boolean) ?? true,
      checksumOk: null,
      scope: ["پیام‌ها", "فایل‌ها", "تنظیمات", "کلید مدیریتی"],
    };
    setState((prev) => ({ ...prev, backups: [backup, ...prev.backups] }));
    setTimeout(() => {
      setState((prev) => {
        if (!prev.backups.some((entry) => entry.id === backup.id)) return prev;
        const next = {
          ...prev,
          backups: prev.backups.map((entry) =>
            entry.id === backup.id
              ? {
                  ...entry,
                  status: "success" as const,
                  sizeBytes: 2.21 * 1024 ** 3,
                  durationSeconds: 431,
                  checksumOk: true,
                }
              : entry,
          ),
        };
        return addEvent(next, {
          actor: prev.admin.name,
          type: "backup.run",
          target: "پشتیبان دستی",
          detail: "پشتیبان دستی با موفقیت کامل شد و صحت آن تأیید شد.",
        });
      });
    }, 1600);
  }, [addEvent, state.providers, state.settings]);

  const verifyBackup = useCallback((id: string) => {
    setState((prev) => ({
      ...prev,
      backups: prev.backups.map((entry) =>
        entry.id === id ? { ...entry, checksumOk: true } : entry,
      ),
    }));
  }, []);

  const deleteBackup = useCallback(
    (id: string) => {
      setState((prev) => {
        const backup = prev.backups.find((entry) => entry.id === id);
        if (!backup) return prev;
        const next = { ...prev, backups: prev.backups.filter((entry) => entry.id !== id) };
        return addEvent(next, {
          actor: prev.admin.name,
          type: "backup.restore",
          target: `حذف پشتیبان ${backup.id}`,
          severity: "warning",
          detail: "نسخه پشتیبان حذف شد (شبیه‌سازی).",
        });
      });
    },
    [addEvent],
  );

  const recordRestore = useCallback(
    (id: string) => {
      setState((prev) => {
        const backup = prev.backups.find((entry) => entry.id === id);
        if (!backup) return prev;
        return addEvent(prev, {
          actor: prev.admin.name,
          type: "backup.restore",
          target: `پشتیبان ${backup.id}`,
          severity: "critical",
          detail: "درخواست بازیابی ثبت شد؛ در نسخه واقعی ابتدا کلیدها و سپس داده بازیابی می‌شوند.",
        });
      });
    },
    [addEvent],
  );

  const recordAdminAccess = useCallback(
    (conversationId: string, reason: string) => {
      setState((prev) => {
        const conversation = prev.conversations.find((entry) => entry.id === conversationId);
        const next: AppState = {
          ...prev,
          adminAccess: [
            {
              id: uid("ar"),
              at: nowIso(),
              conversationId,
              reason: reason.trim() || "بدون دلیل ثبت‌شده",
            },
            ...prev.adminAccess,
          ],
        };
        return addEvent(next, {
          actor: prev.admin.name,
          type: "admin.content.view",
          target: conversation?.title ?? conversationId,
          severity: "critical",
          detail: `مشاهده مدیریتی محتوا ثبت شد. دلیل: ${reason.trim() || "بدون دلیل"}`,
        });
      });
    },
    [addEvent],
  );

  const revokeSession = useCallback((id: string) => {
    setState((prev) => ({
      ...prev,
      sessions: prev.sessions.filter((entry) => entry.id !== id),
    }));
  }, []);

  const value = useMemo<StoreValue>(
    () => ({
      state,
      toasts,
      setMemberStatus,
      revokeDevice,
      restoreDevice,
      toggleDeviceTrust,
      createInvite,
      cancelInvite,
      setEncryptionMode,
      setDefaultProvider,
      setProviderStatus,
      updateFile,
      deleteFile,
      updateSetting,
      runBackup,
      verifyBackup,
      deleteBackup,
      recordRestore,
      recordAdminAccess,
      revokeSession,
      pushToast,
      dismissToast,
    }),
    [
      state,
      toasts,
      setMemberStatus,
      revokeDevice,
      restoreDevice,
      toggleDeviceTrust,
      createInvite,
      cancelInvite,
      setEncryptionMode,
      setDefaultProvider,
      setProviderStatus,
      updateFile,
      deleteFile,
      updateSetting,
      runBackup,
      verifyBackup,
      deleteBackup,
      recordRestore,
      recordAdminAccess,
      revokeSession,
      pushToast,
      dismissToast,
    ],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreValue {
  const value = useContext(StoreContext);
  if (!value) throw new Error("useStore must be used inside StoreProvider.");
  return value;
}
