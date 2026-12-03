import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { createInitialState } from "../mock/data";
import {
  StoreContext,
  type ActionResult,
  type CreateInviteResult,
  type StoreActions,
  type StoreValue,
  type Toast,
  type ToastTone,
} from "./context";
import type {
  AppState,
  Backup,
  DeviceStatus,
  EncryptionMode,
  Invite,
  InviteMode,
  LogResult,
  LogSeverity,
  MemberStatus,
  ProviderStatus,
  SettingItem,
} from "./types";

export type { ToastTone, Toast } from "./context";
export { useStore } from "./context";

const nowIso = () => new Date().toISOString();
let counter = 0;
const uid = (prefix: string) => `${prefix}-${Date.now()}-${(counter += 1)}`;

function inviteToken(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const part = (length: number) =>
    Array.from({ length }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
  return `${part(4)}-${part(4)}`;
}

const ok: ActionResult = { ok: true };
const mockOnly = (feature: string): ActionResult => ({
  ok: false,
  code: "mock_mode",
  message: `${feature} در حالت نمایشی شبیه‌سازی می‌شود.`,
});

/**
 * Explicit development-only mock store. It is used only when the build sets
 * VITE_KINOVA_ADMIN_MODE=mock; every screen also shows a mock-data banner so
 * this data can never be mistaken for a live installation.
 */
export function MockStoreProvider({ children }: { children: ReactNode }) {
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

  const updateSetting = useCallback(
    async (id: string, value: SettingItem["value"]): Promise<ActionResult> => {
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
      return ok;
    },
    [addEvent],
  );

  const actions = useMemo<StoreActions>(() => {
    const setMemberStatus = async (id: string, status: MemberStatus): Promise<ActionResult> => {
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
      return ok;
    };

    return {
      setMemberStatus,
      revokeDevice: async (id, reason) => {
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
            detail: `دسترسی دستگاه لغو شد؛ دلیل: ${reason}`,
          });
        });
        return ok;
      },
      createInvite: async (input: {
        mode: InviteMode;
        maxUses: number;
        expiresInHours: number;
      }): Promise<CreateInviteResult> => {
        const invite: Invite = {
          id: uid("inv"),
          token: inviteToken(),
          code: inviteToken(),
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
        return { ok: true, invite };
      },
      cancelInvite: async (id) => {
        setState((prev) => ({
          ...prev,
          invites: prev.invites.map((entry) =>
            entry.id === id ? { ...entry, status: "cancelled" as const } : entry,
          ),
        }));
        return ok;
      },
      setEncryptionMode: async (mode: EncryptionMode, note: string) => {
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
        return ok;
      },
      setDefaultProvider: async (id) => {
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
        return ok;
      },
      testProvider: async (id) => {
        setState((prev) => ({
          ...prev,
          providers: prev.providers.map((entry) =>
            entry.id === id
              ? {
                  ...entry,
                  status: (entry.kind === "sftp" ? "error" : "connected") as ProviderStatus,
                  error: entry.kind === "sftp" ? "اتصال SFTP برقرار نشد: کلید میزبان تأیید نشده است." : null,
                  lastCheck: nowIso(),
                }
              : entry,
          ),
        }));
        return mockOnly("تست اتصال");
      },
      connectProvider: async (id) => {
        setState((prev) => ({
          ...prev,
          providers: prev.providers.map((entry) =>
            entry.id === id ? { ...entry, status: "connected" as ProviderStatus, error: null, lastCheck: nowIso() } : entry,
          ),
        }));
        return mockOnly("اتصال ارائه‌دهنده");
      },
      disconnectProvider: async (id) => {
        setState((prev) => ({
          ...prev,
          providers: prev.providers.map((entry) =>
            entry.id === id ? { ...entry, status: "disconnected" as ProviderStatus } : entry,
          ),
        }));
        return mockOnly("قطع اتصال ارائه‌دهنده");
      },
      updateFile: async (id, patch) => {
        setState((prev) => ({
          ...prev,
          files: prev.files.map((entry) =>
            entry.id === id
              ? {
                  ...entry,
                  ...(patch.status ? { status: patch.status } : {}),
                  ...(patch.providerId ? { providerId: patch.providerId } : {}),
                }
              : entry,
          ),
        }));
        return patch.providerId ? mockOnly("مهاجرت فایل") : ok;
      },
      deleteFile: async (id) => {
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
        return ok;
      },
      cleanupOrphans: async (ids) => {
        setState((prev) => ({
          ...prev,
          files: prev.files.filter((entry) => !ids.includes(entry.id)),
        }));
        return ok;
      },
      updateSetting,
      saveSettings: async (updates) => {
        for (const [id, value] of Object.entries(updates)) {
          await updateSetting(id, value);
        }
        return ok;
      },
      runBackup: async () => {
        const backup: Backup = {
          id: uid("bkp"),
          mode: "manual",
          createdAt: nowIso(),
          destinationId: state.providers.find((entry) => entry.isDefault)?.id ?? "p1",
          sizeBytes: 0,
          status: "running",
          durationSeconds: 0,
          includesKeys: false,
          checksumOk: null,
          scope: ["settings", "members", "devices"],
        };
        setState((prev) => ({ ...prev, backups: [backup, ...prev.backups] }));
        return mockOnly("اجرای پشتیبان");
      },
      verifyBackup: async (id) => {
        setState((prev) => ({
          ...prev,
          backups: prev.backups.map((entry) =>
            entry.id === id ? { ...entry, checksumOk: true } : entry,
          ),
        }));
        return mockOnly("تأیید صحت پشتیبان");
      },
      deleteBackup: async (id) => {
        setState((prev) => ({
          ...prev,
          backups: prev.backups.filter((entry) => entry.id !== id),
        }));
        return ok;
      },
      recordRestore: async (id, reason) => {
        setState((prev) => {
          const backup = prev.backups.find((entry) => entry.id === id);
          if (!backup) return prev;
          return addEvent(prev, {
            actor: prev.admin.name,
            type: "backup.restore",
            target: `پشتیبان ${backup.id}`,
            severity: "critical",
            detail: `درخواست بازیابی ثبت شد. دلیل: ${reason}`,
          });
        });
        return mockOnly("بازیابی واقعی");
      },
      recordAdminAccess: async (conversationId, reason) => {
        setState((prev) => {
          const conversation = prev.conversations.find((entry) => entry.id === conversationId);
          const next: AppState = {
            ...prev,
            adminAccess: [
              { id: uid("ar"), at: nowIso(), conversationId, reason },
              ...prev.adminAccess,
            ],
          };
          return addEvent(next, {
            actor: prev.admin.name,
            type: "admin.content.view",
            target: conversation?.title ?? conversationId,
            severity: "critical",
            detail: `مشاهده مدیریتی محتوا ثبت شد. دلیل: ${reason}`,
          });
        });
        return mockOnly("دسترسی مدیریتی به محتوا");
      },
      revokeSession: async (id) => {
        setState((prev) => ({
          ...prev,
          sessions: prev.sessions.filter((entry) => entry.id !== id),
        }));
        return ok;
      },
      refresh: async () => {},
      signOut: async () => {},
      pushToast,
      dismissToast,
    };
  }, [addEvent, dismissToast, pushToast, updateSetting, state.admin.memberId, state.providers]);

  const value = useMemo<StoreValue>(
    () => ({
      ...actions,
      state,
      toasts,
      status: "ready",
      mode: "mock",
      config: null,
      sectionErrors: {},
      lastLoadedAt: nowIso(),
      identity: { name: state.admin.name, email: state.admin.email, role: state.admin.role, memberId: state.admin.memberId },
    }),
    [actions, state, toasts],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export { MockStoreProvider as StoreProvider };