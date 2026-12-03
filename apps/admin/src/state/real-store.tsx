import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { ApiError } from "../lib/api/client";
import type { RealApiRuntime } from "../lib/api";
import type {
  AlertRecord,
  ApiErrorRecord,
  AttachmentRecord,
  AuditRecord,
  BackupList,
  ConversationRecord,
  CurrentUserResponse,
  DeviceRecord,
  InvitationRecord,
  LoginHistoryRecord,
  MemberRecord,
  MonitoringSummary,
  SessionRecord,
  SettingHistoryEntry,
  SettingsResponse,
  StorageOverview,
  SystemEventRecord,
} from "../lib/api/types";
import {
  StoreContext,
  type ActionResult,
  type CreateInviteResult,
  type DataStatus,
  type StoreActions,
  type StoreValue,
  type Toast,
  type ToastTone,
} from "./context";
import {
  buildState,
  emptyState,
  mapAttachment,
  mapBackupJob,
  mapDevice,
  mapInvite,
  mapMember,
  mapProvider,
} from "./real-state";
import type { AppState, EncryptionMode, Invite, MemberStatus, SettingItem } from "./types";

export type { Toast } from "./context";

const okResult: ActionResult = { ok: true };
let toastCounter = 0;
const nextToastId = () => `toast-${Date.now()}-${(toastCounter += 1)}`;

const unsupported = (message: string): ActionResult => ({ ok: false, code: "unsupported", message });

function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.isNetworkError) return "ارتباط با API برقرار نشد. شبکه و نشانی API را بررسی کنید.";
    if (error.isAuthError) return "نشست شما منقضی شده یا باطل شده است.";
    if (error.code === "reauth_required") return "برای این عملیات تأیید مجدد هویت لازم است.";
    if (error.status === 403) return "این حساب اجازه انجام این عملیات را ندارد.";
    if (error.isUnsupported) return "این عملیات در نسخه فعلی API پشتیبانی نمی‌شود.";
    if (error.status === 429) return "تعداد درخواست‌ها بیش از حد مجاز است؛ کمی بعد دوباره تلاش کنید.";
    return `خطای API (${error.status} ${error.code}): ${error.message}`;
  }
  return error instanceof Error ? error.message : "خطای نامشخص رخ داد.";
}

function isAuthFailure(error: unknown): boolean {
  return error instanceof ApiError && error.isAuthError;
}

interface ReauthDialogState {
  reason: string;
  resolve: (token: string | null) => void;
}

interface LoginScreenProps {
  runtime: RealApiRuntime;
  onSubmit: (input: { email: string; password: string; deviceLabel: string }) => Promise<string | null>;
}

function LoginScreen({ runtime, onSubmit }: LoginScreenProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [deviceLabel, setDeviceLabel] = useState(() =>
    typeof navigator === "undefined" ? "مرورگر مدیر" : navigator.userAgent.slice(0, 80),
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const failure = await onSubmit({ email: email.trim(), password, deviceLabel });
    setBusy(false);
    if (failure) setError(failure);
    else setPassword("");
  };

  return (
    <div className="auth-screen">
      <div className="auth-card card">
        <div className="auth-brand">
          <span className="brand-mark" aria-hidden="true">
            K
          </span>
          <div>
            <strong>کینووا</strong>
            <p className="muted tiny">پنل مدیریت نصب</p>
          </div>
        </div>

        <div>
          <h1 className="auth-title">ورود مدیر</h1>
          <p className="muted small">
            این پنل مستقیماً به API نصب <span className="mono">{runtime.config.installationId}</span> متصل می‌شود.
            داده‌های نمایش‌داده‌شده از همین نصب خوانده می‌شوند.
          </p>
        </div>

        <div className="auth-meta">
          <span>محیط: {runtime.config.environment}</span>
          <span>مبنا: {runtime.config.source === "same-origin" ? "همان مبدا" : runtime.config.source}</span>
          <span className="mono">{runtime.client.baseUrl || window.location.origin}</span>
        </div>

        <form className="stack" style={{ gap: 14 }} onSubmit={submit}>
          <label className="field">
            <span className="field-label">ایمیل مدیر</span>
            <input
              className="input"
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">گذرواژه</span>
            <input
              className="input"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">نام این دستگاه</span>
            <input
              className="input"
              value={deviceLabel}
              maxLength={100}
              onChange={(event) => setDeviceLabel(event.target.value)}
            />
            <span className="field-help">این نام در نشست‌ها و گزارش‌های حسابرسی ثبت می‌شود.</span>
          </label>

          {error ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : null}

          <button className="btn btn-primary btn-md" type="submit" disabled={busy}>
            {busy ? "در حال ورود…" : "ورود به پنل"}
          </button>
        </form>

        <p className="muted tiny">
          نشست با کوکی HttpOnly نگهداری می‌شود؛ گذرواژه هرگز ذخیره نمی‌شود. اگر این حساب مدیر نباشد، ورود رد
          می‌شود.
        </p>
      </div>
    </div>
  );
}

function ReauthDialog({
  dialog,
  onCancel,
  onSubmit,
}: {
  dialog: ReauthDialogState;
  onCancel: () => void;
  onSubmit: (password: string) => Promise<string | null>;
}) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !password) return;
    setBusy(true);
    setError(null);
    const failure = await onSubmit(password);
    setBusy(false);
    if (failure) setError(failure);
    else setPassword("");
  };

  return (
    <div className="modal-backdrop" role="presentation">
      <div className="modal modal-sm" role="dialog" aria-modal="true" aria-labelledby="reauth-title">
        <div className="modal-header">
          <div>
            <h2 id="reauth-title">تأیید مجدد هویت</h2>
            <p>{dialog.reason}</p>
          </div>
        </div>
        <form onSubmit={submit}>
          <div className="modal-body stack" style={{ gap: 10 }}>
            <label className="field">
              <span className="field-label">گذرواژه مدیر</span>
              <input
                className="input"
                type="password"
                autoFocus
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
            {error ? (
              <p className="field-error" role="alert">
                {error}
              </p>
            ) : null}
            <p className="muted tiny">
              این عملیات حساس است. توکن تأیید کوتاه‌عمر است، فقط یک بار استفاده می‌شود و در گزارش حسابرسی ثبت
              خواهد شد.
            </p>
          </div>
          <div className="modal-footer">
            <button className="btn btn-secondary btn-sm" type="button" onClick={onCancel} disabled={busy}>
              انصراف
            </button>
            <button className="btn btn-primary btn-sm" type="submit" disabled={busy || !password}>
              {busy ? "در حال تأیید…" : "تأیید و اجرا"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function GuardScreen({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="auth-screen">
      <div className="auth-card card">
        <h1 className="auth-title">{title}</h1>
        <p className="muted small">{description}</p>
        {action}
      </div>
    </div>
  );
}

export function RealStoreProvider({ runtime, children }: { runtime: RealApiRuntime; children: ReactNode }) {
  const { api, client, config } = runtime;
  const [phase, setPhase] = useState<"restoring" | "unauthenticated" | "forbidden" | "authenticated">("restoring");
  const [state, setState] = useState<AppState | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [status, setStatus] = useState<DataStatus>("booting");
  const [sectionErrors, setSectionErrors] = useState<Record<string, string>>({});
  const [lastLoadedAt, setLastLoadedAt] = useState<string | null>(null);
  const [identity, setIdentity] = useState<StoreValue["identity"]>(null);
  const [reauthDialog, setReauthDialog] = useState<ReauthDialogState | null>(null);
  const meRef = useRef<CurrentUserResponse | null>(null);
  const refreshingRef = useRef(false);
  const toastTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const pushToast = useCallback((toast: Omit<Toast, "id">) => {
    const id = nextToastId();
    setToasts((current) => [...current, { ...toast, id }]);
    const timer = setTimeout(() => {
      setToasts((current) => current.filter((entry) => entry.id !== id));
      toastTimers.current.delete(id);
    }, 4600);
    toastTimers.current.set(id, timer);
  }, []);

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimers.current.get(id);
    if (timer) clearTimeout(timer);
    toastTimers.current.delete(id);
    setToasts((current) => current.filter((entry) => entry.id !== id));
  }, []);

  const markSignedOut = useCallback((message?: string) => {
    client.clearSession();
    meRef.current = null;
    setIdentity(null);
    setState(null);
    setSectionErrors({});
    setLastLoadedAt(null);
    setStatus("unauthenticated");
    setPhase("unauthenticated");
    if (message) pushToast({ tone: "warning", title: "نشست پایان یافت", description: message });
  }, [client, pushToast]);

  const acceptIdentity = useCallback((me: CurrentUserResponse): boolean => {
    if (!me.admin || me.admin.status !== "active") return false;
    meRef.current = me;
    setIdentity({
      name: me.user.displayName,
      email: me.user.email,
      role: me.member?.role ?? "admin",
      memberId: me.member?.id ?? "",
    });
    return true;
  }, []);

  const loadAll = useCallback(async () => {
    let me = meRef.current;
    const errors: Record<string, string> = {};
    try {
      const fresh = await api.me();
      me = fresh;
      meRef.current = fresh;
    } catch (error) {
      if (isAuthFailure(error)) {
        markSignedOut("برای ادامه دوباره وارد شوید.");
        return;
      }
      errors["identity"] = describeError(error);
    }
    if (!me) return;

    const capabilities = config.capabilities;
    const messagingUnsupported = capabilities["messaging"] === false;

    const capture = async <T,>(name: string, promise: Promise<T>, fallback: T): Promise<T> => {
      try {
        return await promise;
      } catch (error) {
        errors[name] = describeError(error);
        if (isAuthFailure(error)) throw error;
        return fallback;
      }
    };

    const iso = new Date().toISOString();
    const results = await Promise.all([
      capture("profile", api.adminProfile(), null),
      capture("keys", api.adminKeys(), { items: [] }),
      capture("members", api.listMembers(), { items: [], meta: { page: 1, pageSize: 0, total: 0 } }),
      capture("devices", api.devices(), { items: [] }),
      capture("invitations", api.invitations(), { items: [] }),
      messagingUnsupported
        ? Promise.resolve<{ items: ConversationRecord[]; meta: never } | null>(null)
        : capture("conversations", api.conversations(), { items: [], meta: { page: 1, pageSize: 0, total: 0 } }),
      capture("attachments", api.attachments(), { items: [], meta: { page: 1, pageSize: 0, total: 0 } }),
      capture("storage", api.storageOverview(), { defaultProvider: null, providers: [] }),
      capture("monitoring", api.monitoringSummary(), null),
      capture("backups", api.backups(), { backupKeyConfigured: false, scheduleRunner: false, jobs: [], policy: null }),
      capture("settings", api.settings(), { items: [], groups: [], catalogVersion: 0 }),
      capture("encryptionHistory", api.settingHistory("encryption.mode"), { items: [] }),
      capture("audit", api.audit(), { items: [], meta: { page: 1, pageSize: 0, total: 0 } }),
      capture("events", api.systemEvents(), { items: [], meta: { page: 1, pageSize: 0, total: 0 } }),
      capture("errors", api.apiErrors(), { items: [], meta: { page: 1, pageSize: 0, total: 0 } }),
      capture("alerts", api.alerts(), { generatedAt: iso, alerts: [] }),
      capture("accessLogs", api.accessLogs(), { items: [] }),
      capture("sessions", api.sessions(), { items: [] }),
      capture("loginHistory", api.loginHistory(), { items: [], meta: { page: 1, pageSize: 0, total: 0 } }),
    ]).catch((error: unknown) => {
      if (isAuthFailure(error)) {
        markSignedOut("برای ادامه دوباره وارد شوید.");
        return null;
      }
      throw error;
    });

    if (!results) return;
    const [
      profile,
      keys,
      members,
      devices,
      invitations,
      conversations,
      attachments,
      overview,
      summary,
      backups,
      settings,
      encryptionHistory,
      audit,
      systemEvents,
      apiErrors,
      alerts,
      accessLogs,
      sessions,
      loginHistory,
    ] = results;

    if (messagingUnsupported) {
      errors["messaging"] = "پیام‌رسانی در تنظیمات این نصب غیرفعال است.";
    }

    const fallbackProfile = {
      id: me.admin?.id ?? me.user.id,
      email: me.user.email,
      displayName: me.user.displayName,
      memberId: me.member?.id ?? null,
      memberRole: me.member?.role ?? null,
      createdAt: me.admin?.createdAt ?? null,
      lastLoginAt: me.admin?.lastLoginAt ?? null,
      activeKeyVersions: 0,
    };

    const next = buildState({
      me,
      profile: profile ?? fallbackProfile,
      keys: keys.items,
      members: members.items as MemberRecord[],
      devices: devices.items as DeviceRecord[],
      invitations: invitations.items as InvitationRecord[],
      conversations: conversations ? (conversations.items as ConversationRecord[]) : [],
      messages: [],
      attachments: attachments.items as AttachmentRecord[],
      overview: overview as StorageOverview,
      summary: summary as MonitoringSummary | null,
      backups: backups as BackupList,
      settings: settings as SettingsResponse,
      encryptionHistory: encryptionHistory.items as SettingHistoryEntry[],
      audit: audit.items as AuditRecord[],
      systemEvents: systemEvents.items as SystemEventRecord[],
      apiErrors: apiErrors.items as ApiErrorRecord[],
      alerts: alerts.alerts as AlertRecord[],
      accessLogs: accessLogs.items,
      sessions: sessions.items as SessionRecord[],
      loginHistory: loginHistory.items as LoginHistoryRecord[],
    });

    setState(next);
    setSectionErrors(errors);
    setLastLoadedAt(new Date().toISOString());
    setStatus(Object.keys(errors).length > 0 ? "degraded" : "ready");
  }, [api, config.capabilities, markSignedOut]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const me = await client.restore();
      if (!alive) return;
      if (!me) {
        setPhase("unauthenticated");
        setStatus("unauthenticated");
        return;
      }
      if (!acceptIdentity(me)) {
        await client.logout().catch(() => undefined);
        if (!alive) return;
        setPhase("forbidden");
        setStatus("unauthenticated");
        return;
      }
      setPhase("authenticated");
      setStatus("loading");
      setState(emptyState(me.user.displayName, me.user.email));
      await loadAll();
    })();
    return () => {
      alive = false;
    };
  }, [acceptIdentity, client, loadAll]);

  const login = useCallback(
    async (input: { email: string; password: string; deviceLabel: string }): Promise<string | null> => {
      try {
        await client.login(input);
        const me = await api.me();
        if (!acceptIdentity(me)) {
          await client.logout().catch(() => undefined);
          return "این حساب حساب مدیر فعال نیست و اجازه ورود به پنل را ندارد.";
        }
        setPhase("authenticated");
        setStatus("loading");
        setState(emptyState(me.user.displayName, me.user.email));
        await loadAll();
        return null;
      } catch (error) {
        client.clearSession();
        if (error instanceof ApiError && error.code === "invalid_credentials") {
          return "ایمیل یا گذرواژه نادرست است.";
        }
        if (error instanceof ApiError && error.code === "account_disabled") {
          return "این حساب غیرفعال شده است.";
        }
        if (error instanceof ApiError && error.status === 429) {
          return "تعداد تلاش‌های ناموفق زیاد است؛ کمی بعد دوباره تلاش کنید.";
        }
        return describeError(error);
      }
    },
    [acceptIdentity, api, client, loadAll],
  );

  const requestReauth = useCallback((reason: string) => {
    return new Promise<string | null>((resolve) => {
      setReauthDialog({ reason, resolve });
    });
  }, []);

  const finishFailure = useCallback(
    (error: unknown): ActionResult => {
      if (isAuthFailure(error)) {
        markSignedOut("برای ادامه دوباره وارد شوید.");
        return { ok: false, code: "unauthenticated", message: "نشست منقضی شده است." };
      }
      return { ok: false, code: error instanceof ApiError ? error.code : "error", message: describeError(error) };
    },
    [markSignedOut],
  );

  const sensitive = useCallback(
    async (reason: string, action: (token: string) => Promise<void>): Promise<ActionResult> => {
      try {
        let token = client.reauthToken;
        if (!token) {
          token = await requestReauth(reason);
          if (!token) {
            return { ok: false, code: "reauth_cancelled", message: "عملیات لغو شد: تأیید هویت انجام نشد." };
          }
        }
        try {
          await action(token);
        } catch (error) {
          client.clearReauthToken();
          if (error instanceof ApiError && error.isReauthError) {
            const retry = await requestReauth(reason);
            if (!retry) {
              return { ok: false, code: "reauth_cancelled", message: "عملیات لغو شد: تأیید هویت انجام نشد." };
            }
            await action(retry);
          } else {
            throw error;
          }
        }
        client.clearReauthToken();
        return okResult;
      } catch (error) {
        return finishFailure(error);
      }
    },
    [client, finishFailure, requestReauth],
  );

  const apply = useCallback((patch: Partial<AppState>) => {
    setState((current) => (current ? { ...current, ...patch } : current));
  }, []);

  const reloadMembers = useCallback(async () => {
    const result = await api.listMembers();
    apply({ members: (result.items as MemberRecord[]).map(mapMember) });
  }, [api, apply]);

  const reloadDevices = useCallback(async () => {
    const result = await api.devices();
    apply({ devices: (result.items as DeviceRecord[]).map(mapDevice) });
  }, [api, apply]);

  const reloadInvites = useCallback(async () => {
    const result = await api.invitations();
    apply({ invites: (result.items as InvitationRecord[]).map(mapInvite) });
  }, [api, apply]);

  const reloadAttachments = useCallback(async () => {
    const [attachments, overview] = await Promise.all([api.attachments(), api.storageOverview()]);
    const fallbackProvider = overview.defaultProvider?.id ?? overview.providers[0]?.id ?? "";
    apply({ files: (attachments.items as AttachmentRecord[]).map((item) => mapAttachment(item, fallbackProvider)) });
  }, [api, apply]);

  const reloadStorage = useCallback(async () => {
    const [overview, summary, attachments] = await Promise.all([
      api.storageOverview(),
      api.monitoringSummary().catch(() => null),
      api.attachments(),
    ]);
    const defaultProviderId = overview.defaultProvider?.id ?? overview.providers[0]?.id ?? "";
    apply({
      providers: overview.providers.map((provider) => mapProvider(provider, summary)),
      files: (attachments.items as AttachmentRecord[]).map((item) => mapAttachment(item, defaultProviderId)),
    });
  }, [api, apply]);

  const reloadBackups = useCallback(async () => {
    const result = await api.backups();
    apply({ backups: result.jobs.map(mapBackupJob) });
  }, [api, apply]);

  const reloadSettings = useCallback(async () => {
    const result = await api.settings();
    const items: SettingItem[] = result.items
      .filter((item) => item.key !== "encryption.mode")
      .map((item) => ({
        id: item.key,
        group: item.group,
        title: item.title,
        description: item.description,
        control: item.control,
        value: item.value,
        options: Array.isArray(item.options)
          ? item.options.map((option) =>
              typeof option === "string" ? { value: option, label: option } : option,
            )
          : undefined,
        unit: item.unit ?? undefined,
        sensitive: item.sensitive,
      }));
    const modeRecord = result.items.find((item) => item.key === "encryption.mode");
    const mode: EncryptionMode = modeRecord?.value === "e2ee" ? "e2ee" : "managed";
    let history: SettingHistoryEntry[] = [];
    try {
      history = (await api.settingHistory("encryption.mode")).items;
    } catch {
      history = [];
    }
    setState((current) =>
      current
        ? {
            ...current,
            settings: items,
            encryption: {
              mode,
              updatedAt: modeRecord?.updatedAt ?? current.encryption.updatedAt,
              history: history.map((entry) => ({
                id: entry.id,
                at: entry.at,
                from: entry.from === "e2ee" ? "e2ee" : "managed",
                to: entry.to === "e2ee" ? "e2ee" : "managed",
                actor: entry.actorUserId ?? "مدیر",
                note: "تغییر ثبت‌شده در تاریخچه تنظیمات",
              })),
            },
          }
        : current,
    );
  }, [api]);

  const reloadSessions = useCallback(async () => {
    const result = await api.sessions();
    apply({
      sessions: (result.items as SessionRecord[]).map((session) => ({
        id: session.id,
        device: session.deviceLabel,
        location: "نامشخص",
        ip: session.ip ?? "نامشخص",
        createdAt: session.createdAt,
        lastActive: session.lastActiveAt,
        current: session.current,
      })),
    });
  }, [api, apply]);

  const reloadAudit = useCallback(async () => {
    const result = await api.audit();
    apply({
      events: (result.items as AuditRecord[]).map((record) => ({
        id: record.id,
        at: record.at,
        actor: record.actorType,
        type: record.action,
        target: [record.targetType, record.targetId].filter(Boolean).join(" ") || "—",
        result: record.result,
        severity: record.severity,
        detail: record.action,
      })),
    });
  }, [api, apply]);

  const actions = useMemo<StoreActions>(() => {
    const refresh = async () => {
      if (refreshingRef.current) return;
      refreshingRef.current = true;
      try {
        await loadAll();
        if (meRef.current) {
          pushToast({ tone: "success", title: "داده‌ها به‌روزرسانی شد", description: "همه بخش‌ها از API نصب خوانده شدند." });
        }
      } catch (error) {
        pushToast({ tone: "error", title: "به‌روزرسانی ناموفق", description: describeError(error) });
      } finally {
        refreshingRef.current = false;
      }
    };

    const signOut = async () => {
      await client.logout().catch(() => undefined);
      markSignedOut();
    };

    return {
      refresh,
      signOut,
      pushToast,
      dismissToast,
      setMemberStatus: async (id: string, memberStatus: MemberStatus) => {
        try {
          await api.updateMember(id, { status: memberStatus });
          await reloadMembers();
          return okResult;
        } catch (error) {
          return finishFailure(error);
        }
      },
      revokeDevice: async (id: string, reason: string) => {
        if (!reason.trim()) {
          return { ok: false, code: "reason_required", message: "دلیل لغو دستگاه الزامی است." };
        }
        const result = await sensitive(`لغو دستگاه «${id}»: ${reason.trim()}`, async (token) => {
          await api.revokeDevice(id, reason.trim(), { reauthToken: token });
        });
        if (result.ok) {
          await reloadDevices().catch((error) => pushToast({ tone: "warning", title: "بارگذاری دستگاه‌ها ناموفق", description: describeError(error) }));
        }
        return result;
      },
      createInvite: async (input): Promise<CreateInviteResult> => {
        try {
          const created = await api.createInvitation({
            expiresInHours: Math.max(1, Math.round(input.expiresInHours)),
            maxUses: Math.max(1, Math.round(input.maxUses)),
            note: input.mode === "qr" ? "دعوت QR" : input.mode === "code" ? "دعوت کد دستی" : "دعوت لینک",
          });
          const invite: Invite = {
            id: created.invitation.id,
            token: created.invitation.token,
            code: created.invitation.code,
            mode: input.mode,
            createdAt: created.invitation.createdAt,
            expiresAt: created.invitation.expiresAt,
            uses: created.invitation.uses,
            maxUses: created.invitation.maxUses,
            status: "active",
            createdBy: identity?.name ?? "مدیر",
          };
          await reloadInvites();
          return { ok: true, invite };
        } catch (error) {
          return finishFailure(error);
        }
      },
      cancelInvite: async (id: string) => {
        try {
          await api.revokeInvitation(id);
          await reloadInvites();
          return okResult;
        } catch (error) {
          return finishFailure(error);
        }
      },
      setEncryptionMode: async (mode: EncryptionMode, note: string) => {
        if (!note.trim()) {
          return { ok: false, code: "reason_required", message: "دلیل تغییر حالت رمزنگاری الزامی است." };
        }
        const result = await sensitive(`تغییر حالت رمزنگاری به ${mode === "e2ee" ? "E2EE" : "مدیریت‌شده"}: ${note.trim()}`, async (token) => {
          await api.changeEncryptionMode(mode, note.trim(), { reauthToken: token });
        });
        if (result.ok) {
          await reloadSettings().catch((error) => pushToast({ tone: "warning", title: "بارگذاری تنظیمات ناموفق", description: describeError(error) }));
        }
        return result;
      },
      setDefaultProvider: async (id: string) => {
        try {
          await api.setDefaultProvider(id);
          await reloadStorage();
          return okResult;
        } catch (error) {
          return finishFailure(error);
        }
      },
      testProvider: async (id: string) => {
        try {
          const result = await api.testProvider(id);
          await reloadStorage();
          if (result.status !== "connected") {
            return {
              ok: false,
              code: "provider_error",
              message: `تست اتصال ناموفق بود (وضعیت: ${result.status}${result.account ? ` · ${result.account}` : ""}).`,
            };
          }
          return okResult;
        } catch (error) {
          return finishFailure(error);
        }
      },
      connectProvider: async (id: string) => {
        try {
          const result = await api.connectProvider(id);
          await reloadStorage();
          if (result.status !== "connected") {
            return { ok: false, code: "provider_error", message: `اتصال برقرار نشد (وضعیت: ${result.status}).` };
          }
          return okResult;
        } catch (error) {
          return finishFailure(error);
        }
      },
      disconnectProvider: async (id: string) => {
        try {
          await api.disconnectProvider(id);
          await reloadStorage();
          return okResult;
        } catch (error) {
          return finishFailure(error);
        }
      },
      updateFile: async (id, patch) => {
        if (patch.providerId) {
          return unsupported("مهاجرت فایل بین ارائه‌دهنده‌ها در API فعلی پشتیبانی نمی‌شود.");
        }
        try {
          if (patch.status === "archived") {
            await api.archiveAttachment(id);
          } else if (patch.status === "stored") {
            await api.restoreAttachment(id);
          } else if (patch.status === "deleted") {
            await api.deleteAttachment(id);
          } else {
            return unsupported("این تغییر وضعیت فایل پشتیبانی نمی‌شود.");
          }
          await reloadAttachments();
          return okResult;
        } catch (error) {
          return finishFailure(error);
        }
      },
      deleteFile: async (id: string) => {
        try {
          await api.deleteAttachment(id);
          await reloadAttachments();
          return okResult;
        } catch (error) {
          return finishFailure(error);
        }
      },
      cleanupOrphans: async () => {
        try {
          await api.cleanupOrphans();
          await reloadAttachments();
          return okResult;
        } catch (error) {
          return finishFailure(error);
        }
      },
      updateSetting: async (id: string, value: SettingItem["value"]) => {
        try {
          await api.updateSettings({ [id]: value });
          setState((current) =>
            current
              ? {
                  ...current,
                  settings: current.settings.map((item) => (item.id === id ? { ...item, value } : item)),
                }
              : current,
          );
          return okResult;
        } catch (error) {
          return finishFailure(error);
        }
      },
      saveSettings: async (updates: Record<string, SettingItem["value"]>) => {
        if (Object.keys(updates).length === 0) return okResult;
        try {
          await api.updateSettings(updates);
          await reloadSettings();
          return okResult;
        } catch (error) {
          return finishFailure(error);
        }
      },
      runBackup: async (scope?: string[]) => {
        try {
          await api.runBackup(scope ? { scope } : {});
          await reloadBackups();
          return okResult;
        } catch (error) {
          return finishFailure(error);
        }
      },
      verifyBackup: async (id: string) => {
        try {
          const result = await api.verifyBackup(id);
          setState((current) =>
            current
              ? {
                  ...current,
                  backups: current.backups.map((backup) =>
                    backup.id === id ? { ...backup, checksumOk: result.valid } : backup,
                  ),
                }
              : current,
          );
          if (!result.valid) {
            return { ok: false, code: "checksum_mismatch", message: "چک‌سام پشتیبان معتبر نیست." };
          }
          return okResult;
        } catch (error) {
          return finishFailure(error);
        }
      },
      deleteBackup: async (id: string) => {
        try {
          await api.deleteBackup(id);
          await reloadBackups();
          return okResult;
        } catch (error) {
          return finishFailure(error);
        }
      },
      recordRestore: async (id: string, reason: string) => {
        if (!reason.trim()) {
          return { ok: false, code: "reason_required", message: "دلیل بازیابی الزامی است." };
        }
        const result = await sensitive(`بازیابی تنظیمات از پشتیبان ${id}: ${reason.trim()}`, async (token) => {
          await api.restoreBackup(id, reason.trim(), { reauthToken: token });
        });
        if (result.ok) {
          await Promise.all([
            reloadSettings().catch(() => undefined),
            reloadBackups().catch(() => undefined),
            reloadAudit().catch(() => undefined),
          ]);
        }
        return result;
      },
      recordAdminAccess: async () =>
        unsupported(
          "دسترسی مدیر به محتوای رمزنگاری‌شده از مرورگر پشتیبانی نمی‌شود؛ به دستگاه مدیر با کلید فعال نیاز دارد.",
        ),
      revokeSession: async (id: string) => {
        try {
          await api.revokeSession(id);
          await reloadSessions();
          return okResult;
        } catch (error) {
          return finishFailure(error);
        }
      },
    };
  }, [
    api,
    apply,
    client,
    dismissToast,
    finishFailure,
    identity?.name,
    loadAll,
    markSignedOut,
    pushToast,
    reloadAttachments,
    reloadAudit,
    reloadBackups,
    reloadDevices,
    reloadInvites,
    reloadSessions,
    reloadSettings,
    reloadStorage,
    sensitive,
  ]);

  const value = useMemo<StoreValue>(
    () => ({
      ...actions,
      state:
        state ??
        emptyState(identity?.name ?? "مدیر", identity?.email ?? ""),
      toasts,
      status,
      mode: "real",
      config,
      sectionErrors,
      lastLoadedAt,
      identity,
    }),
    [actions, config, identity, lastLoadedAt, sectionErrors, state, status, toasts],
  );

  if (phase === "restoring") {
    return (
      <div className="boot-screen">
        <div className="stack" style={{ gap: 10, alignItems: "center" }}>
          <span className="brand-mark">K</span>
          <p>در حال برقراری نشست با نصب {config.installationId}…</p>
        </div>
      </div>
    );
  }

  if (phase === "forbidden") {
    return (
      <GuardScreen
        title="دسترسی مدیریتی لازم است"
        description="این حساب وارد شده است اما حساب مدیر فعال نیست. با حساب مدیر وارد شوید."
        action={
          <button className="btn btn-primary btn-md" type="button" onClick={() => void actions.signOut()}>
            خروج و ورود دوباره
          </button>
        }
      />
    );
  }

  if (phase === "unauthenticated") {
    return <LoginScreen runtime={runtime} onSubmit={login} />;
  }

  return (
    <StoreContext.Provider value={value}>
      {children}
      {reauthDialog ? (
        <ReauthDialog
          dialog={reauthDialog}
          onCancel={() => {
            reauthDialog.resolve(null);
            setReauthDialog(null);
          }}
          onSubmit={async (password) => {
            try {
              const token = await client.reauth(password);
              reauthDialog.resolve(token);
              setReauthDialog(null);
              return null;
            } catch (error) {
              if (isAuthFailure(error)) {
                markSignedOut("برای ادامه دوباره وارد شوید.");
                reauthDialog.resolve(null);
                setReauthDialog(null);
                return "نشست منقضی شد؛ دوباره وارد شوید.";
              }
              return describeError(error);
            }
          }}
        />
      ) : null}
    </StoreContext.Provider>
  );
}