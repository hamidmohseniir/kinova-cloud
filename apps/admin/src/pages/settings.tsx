import { useMemo, useState } from "react";
import { Icon, type IconName } from "../components/Icon";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  KeyValue,
  PageHeader,
  Select,
  Toggle,
} from "../components/primitives";
import { encryptionLabels } from "../i18n/fa";
import { formatDateTime, formatNumber } from "../lib/format";
import { useStore } from "../state/store";
import type { EncryptionMode, SettingItem } from "../state/types";

const groupMeta: Record<string, { label: string; icon: IconName; description: string }> = {
  general: { label: "عمومی", icon: "sliders", description: "نام فضای خانوادگی و منطقه زمانی" },
  membership: { label: "عضویت", icon: "users", description: "سیاست پذیرش اعضا و نقش پیش‌فرض" },
  devices: { label: "دستگاه‌ها", icon: "devices", description: "سقف دستگاه و مهلت نشست" },
  security: { label: "امنیت", icon: "shield", description: "تأیید مجدد و محدودیت ورود ناموفق" },
  encryption: { label: "رمزنگاری", icon: "key", description: "حالت رمزنگاری پیام‌ها و فایل‌ها" },
  messaging: { label: "پیام‌رسان", icon: "chat", description: "محدودیت اندازه پیام و رسیدها" },
  files: { label: "رسانه و فایل", icon: "image", description: "سقف بارگذاری و مدت نگهداری" },
  backup: { label: "پشتیبان‌گیری", icon: "backup", description: "نسخه‌های نگهداری و کلیدهای مدیریتی" },
  retention: { label: "نگهداری داده", icon: "archive", description: "مدت نگهداری گزارش حسابرسی" },
  cleanup: { label: "پاک‌سازی", icon: "trash", description: "سن پاک‌سازی فایل‌های بدون ارجاع" },
  transfer: { label: "انتقال", icon: "refresh", description: "اندازه قطعه‌های انتقال" },
  notifications: { label: "اعلان‌ها", icon: "bell", description: "خلاصه دوره‌ای حسابرسی" },
  quota: { label: "سهمیه‌ها", icon: "database", description: "سهمیه هر عضو و آستانه هشدار" },
  monitoring: { label: "نظارت", icon: "activity", description: "فاصله بررسی سلامت و سقف خروجی گزارش" },
};

const groupOrder = Object.keys(groupMeta);

function sameValue(a: SettingItem["value"], b: SettingItem["value"]) {
  return String(a) === String(b);
}

export function SettingsPage() {
  const { state, saveSettings, setEncryptionMode, pushToast } = useStore();
  const [activeGroup, setActiveGroup] = useState("general");
  const [drafts, setDrafts] = useState<Record<string, SettingItem["value"]>>({});
  const [modeTarget, setModeTarget] = useState<EncryptionMode | null>(null);
  const [saving, setSaving] = useState(false);

  const groups = useMemo(() => {
    const ids = Array.from(new Set(state.settings.map((setting) => setting.group)));
    ids.sort((a, b) => {
      const indexA = groupOrder.indexOf(a);
      const indexB = groupOrder.indexOf(b);
      return (indexA === -1 ? 999 : indexA) - (indexB === -1 ? 999 : indexB);
    });
    return ids.map((id) => ({
      id,
      ...(groupMeta[id] ?? { label: id, icon: "sliders" as IconName, description: "" }),
    }));
  }, [state.settings]);

  const effectiveGroup = groups.some((group) => group.id === activeGroup)
    ? activeGroup
    : (groups[0]?.id ?? "");

  const valueFor = (setting: SettingItem): SettingItem["value"] => {
    const draft = drafts[setting.id];
    return draft === undefined ? setting.value : draft;
  };
  const isDirty = (setting: SettingItem) => {
    const draft = drafts[setting.id];
    return draft !== undefined && !sameValue(draft, setting.value);
  };
  const dirtySettings = state.settings.filter(isDirty);
  const currentGroupSettings = state.settings.filter((setting) => setting.group === effectiveGroup);
  const groupDirty = currentGroupSettings.filter(isDirty);
  const sensitiveUnsaved = groupDirty.some((setting) => setting.sensitive);

  const modeLabel = (mode: EncryptionMode) => encryptionLabels[mode];
  const currentMode = state.encryption.mode;

  const history = useMemo(
    () => [...state.encryption.history].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()),
    [state.encryption.history],
  );

  const setDraft = (id: string, value: SettingItem["value"]) => {
    setDrafts((current) => ({ ...current, [id]: value }));
  };

  const saveGroup = async () => {
    if (groupDirty.length === 0 || saving) return;
    setSaving(true);
    const updates = Object.fromEntries(groupDirty.map((setting) => [setting.id, valueFor(setting)]));
    const result = await saveSettings(updates);
    setSaving(false);
    if (!result.ok) {
      pushToast({ tone: "error", title: "ذخیره تنظیمات ناموفق", description: result.message });
      return;
    }
    setDrafts((current) => {
      const next = { ...current };
      groupDirty.forEach((setting) => delete next[setting.id]);
      return next;
    });
    pushToast({ tone: "success", title: "تنظیمات ذخیره شد", description: "تغییرات از API نصب ثبت و در حسابرسی درج شد." });
  };

  const resetGroup = () => {
    setDrafts((current) => {
      const next = { ...current };
      groupDirty.forEach((setting) => delete next[setting.id]);
      return next;
    });
  };

  return (
    <>
      <PageHeader
        title="سیاست‌ها و تنظیمات سیستم"
        description="گروه‌های تنظیمات این نصب با مقدار فعلی، وضعیت ذخیره‌نشده و هشدار برای موارد حساس."
        meta={
          <>
            <Badge tone={dirtySettings.length > 0 ? "warn" : "ok"} dot>
              {dirtySettings.length > 0 ? `${formatNumber(dirtySettings.length)} تغییر ذخیره‌نشده` : "همه ذخیره شده"}
            </Badge>
            <Badge tone={currentMode === "e2ee" ? "accent" : "info"}>
              رمزنگاری: {modeLabel(currentMode)}
            </Badge>
          </>
        }
      />

      <Card
        title="حالت رمزنگاری"
        subtitle="این تنظیم فقط بر پیام‌ها و فایل‌های جدید اثر دارد"
        actions={
          <div className="mode-switch" role="group" aria-label="انتخاب حالت رمزنگاری">
            <button
              type="button"
              className={`mode-button ${currentMode === "managed" ? "active" : ""}`.trim()}
              onClick={() => currentMode !== "managed" && setModeTarget("managed")}
            >
              مدیریت‌شده
            </button>
            <button
              type="button"
              className={`mode-button ${currentMode === "e2ee" ? "active" : ""}`.trim()}
              onClick={() => currentMode !== "e2ee" && setModeTarget("e2ee")}
            >
              سرتاسری (E2EE)
            </button>
          </div>
        }
      >
        <div className="encryption-cards">
          <div className={`encryption-card ${currentMode === "managed" ? "selected" : ""}`.trim()}>
            <div className="row between">
              <strong>رمزنگاری مدیریت‌شده</strong>
              {currentMode === "managed" ? <Badge tone="accent">فعال</Badge> : null}
            </div>
            <p className="muted small">
              پیام‌ها و فایل‌های جدید برای کلید عمومی مدیر نیز بسته‌بندی می‌شوند. در API فعلی، خواندن محتوای
              مدیریتی از این پنل وب پشتیبانی نمی‌شود؛ این کار به دستگاه مدیر با کلید فعال نیاز دارد و همه درخواست‌ها
              با دلیل و حسابرسی انجام می‌شوند.
            </p>
            <ul className="plain-list small">
              <li>امکان بازیابی مدیریتی فقط با دستگاه و کلید مدیر</li>
              <li>کلید خصوصی مدیر خارج از Worker و D1 نگهداری می‌شود</li>
              <li>مناسب نظارت خانوادگی آگاهانه</li>
            </ul>
          </div>
          <div className={`encryption-card ${currentMode === "e2ee" ? "selected" : ""}`.trim()}>
            <div className="row between">
              <strong>رمزنگاری سرتاسری (E2EE)</strong>
              {currentMode === "e2ee" ? <Badge tone="accent">فعال</Badge> : null}
            </div>
            <p className="muted small">
              کلید پیام فقط روی دستگاه‌های اعضا وجود دارد. مدیر حتی با کلید عمومی خود نمی‌تواند محتوای جدید را رمزگشایی
              کند؛ فقط فراداده برای نظارت در دسترس است.
            </p>
            <ul className="plain-list small">
              <li>حریم خصوصی کامل اعضا برای محتوای جدید</li>
              <li>بازیابی محتوای E2EE بدون کلید اعضا ممکن نیست</li>
              <li>مناسب مکالمات حساس خانوادگی</li>
            </ul>
          </div>
        </div>

        <div className="grid cols-2" style={{ marginTop: 12 }}>
          <KeyValue
            rows={[
              { label: "حالت فعلی", value: modeLabel(currentMode) },
              { label: "آخرین تغییر", value: formatDateTime(state.encryption.updatedAt) },
              { label: "نسخه کلید عمومی مدیر", value: state.key.version > 0 ? `v${formatNumber(state.key.version)}` : "ثبت نشده" },
              { label: "وضعیت کلید", value: state.key.status === "ready" ? "آماده" : "در حال چرخش" },
              {
                label: "پشتیبان کلید",
                value: state.key.backups > 0 ? `${formatNumber(state.key.backups)} نسخه` : "ندارد",
              },
            ]}
          />
          <div className="callout callout-info">
            <Icon name="shield" size={18} />
            <div className="small">
              کلید خصوصی مدیر در Worker یا D1 ذخیره نمی‌شود. فعال‌سازی دسترسی مدیریتی، محتوای E2EE قدیمی را افشا نمی‌کند و
              غیرفعال‌سازی آن، نسخه‌های کلید قدیمی را از بین نمی‌برد. هر تغییر حالت به‌عنوان رویداد بحرانی ثبت می‌شود.
            </div>
          </div>
        </div>

        <h3 className="small-heading">تاریخچه تغییر حالت</h3>
        {history.length === 0 ? (
          <EmptyState icon="clock" title="تغییری ثبت نشده است" />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">زمان</th>
                  <th scope="col">از</th>
                  <th scope="col">به</th>
                  <th scope="col">توسط</th>
                  <th scope="col">یادداشت</th>
                </tr>
              </thead>
              <tbody>
                {history.map((entry) => (
                  <tr key={entry.id}>
                    <td className="cell-muted">{formatDateTime(entry.at)}</td>
                    <td className="cell-muted">{modeLabel(entry.from)}</td>
                    <td>{modeLabel(entry.to)}</td>
                    <td className="cell-muted">{entry.actor}</td>
                    <td className="cell-muted small">{entry.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="grid settings-layout">
        <Card title="گروه‌های تنظیمات" subtitle={`${formatNumber(groups.length)} گروه از API`}>
          <nav className="settings-nav" aria-label="گروه‌های تنظیمات">
            {groups.map((group) => {
              const settings = state.settings.filter((setting) => setting.group === group.id);
              const dirtyCount = settings.filter(isDirty).length;
              return (
                <button
                  key={group.id}
                  type="button"
                  className={`settings-nav-item ${effectiveGroup === group.id ? "is-active" : ""}`.trim()}
                  onClick={() => setActiveGroup(group.id)}
                >
                  <Icon name={group.icon} size={16} />
                  <span>{group.label}</span>
                  {dirtyCount > 0 ? <span className="nav-dirty">{formatNumber(dirtyCount)}</span> : null}
                </button>
              );
            })}
          </nav>
        </Card>

        <Card
          title={
            <span className="row" style={{ gap: 8 }}>
              <span>{groups.find((group) => group.id === effectiveGroup)?.label ?? "تنظیمات"}</span>
              {groupDirty.length > 0 ? <Badge tone="warn">{formatNumber(groupDirty.length)} تغییر</Badge> : null}
            </span>
          }
          subtitle={groups.find((group) => group.id === effectiveGroup)?.description}
          actions={
            <div className="row" style={{ gap: 6 }}>
              <Button size="sm" variant="ghost" disabled={groupDirty.length === 0 || saving} onClick={resetGroup}>
                بازنشانی
              </Button>
              <Button
                size="sm"
                variant="primary"
                icon="check"
                disabled={groupDirty.length === 0 || saving}
                onClick={() => void saveGroup()}
              >
                {saving ? "در حال ذخیره…" : "ذخیره تغییرات"}
              </Button>
            </div>
          }
        >
          {sensitiveUnsaved ? (
            <div className="callout callout-warn" style={{ marginBottom: 12 }}>
              <Icon name="alertTriangle" size={18} />
              <div>این گروه شامل تنظیمات حساس است؛ تغییرات پس از ذخیره در گزارش حسابرسی با هشدار ثبت می‌شود.</div>
            </div>
          ) : null}

          <div className="stack">
            {currentGroupSettings.length === 0 ? (
              <EmptyState
                icon="sliders"
                title="تنظیمی برای این گروه خوانده نشد"
                description="ممکن است این بخش در بارگذاری API ناموفق بوده یا گروهی تنظیمات نداشته باشد."
              />
            ) : null}
            {currentGroupSettings.map((setting) => {
              const value = valueFor(setting);
              const dirty = isDirty(setting);
              const inputId = `setting-${setting.id}`;
              return (
                <div key={setting.id} className={`setting-row ${dirty ? "dirty" : ""}`.trim()}>
                  <div className="setting-text">
                    <div className="row" style={{ gap: 6 }}>
                      <strong className="small">{setting.title}</strong>
                      {setting.sensitive ? <Badge tone="warn">حساس</Badge> : null}
                      {dirty ? <Badge tone="info">ذخیره‌نشده</Badge> : null}
                    </div>
                    <p className="muted small">{setting.description}</p>
                  </div>
                  <div className="setting-control">
                    {setting.control === "toggle" ? (
                      <Toggle
                        id={inputId}
                        label={setting.title}
                        checked={Boolean(value)}
                        onChange={(checked) => setDraft(setting.id, checked)}
                      />
                    ) : setting.control === "select" ? (
                      <Select
                        value={String(value)}
                        ariaLabel={setting.title}
                        onChange={(next) => setDraft(setting.id, next)}
                        options={setting.options ?? []}
                      />
                    ) : setting.control === "number" ? (
                      <div className="row" style={{ gap: 6 }}>
                        <input
                          id={inputId}
                          className="input"
                          type="number"
                          min={0}
                          aria-label={setting.title}
                          value={Number(value)}
                          onChange={(event) => setDraft(setting.id, Number(event.target.value))}
                          style={{ width: 110 }}
                        />
                        {setting.unit ? <span className="muted small">{setting.unit}</span> : null}
                      </div>
                    ) : (
                      <input
                        id={inputId}
                        className="input"
                        type="text"
                        aria-label={setting.title}
                        value={String(value)}
                        onChange={(event) => setDraft(setting.id, event.target.value)}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      </div>

      <ConfirmDialog
        open={modeTarget !== null}
        title="تغییر حالت رمزنگاری"
        description={`حالت رمزنگاری از «${modeLabel(currentMode)}» به «${modeTarget ? modeLabel(modeTarget) : ""}» تغییر می‌کند.`}
        confirmLabel="ثبت تغییر"
        tone="danger"
        requireReason
        reasonLabel="دلیل تغییر حالت"
        warnings={
          modeTarget === "e2ee"
            ? [
                "مدیر برای پیام‌ها و فایل‌های جدید امکان دسترسی و بازیابی محتوا را از دست می‌دهد.",
                "پیام‌های مدیریت‌شده قبلی همچنان طبق سیاست قبلی در دسترس مدیر می‌مانند.",
                "بازیابی محتوای جدید بدون کلید اعضا ممکن نیست.",
                "این تغییر به‌عنوان رویداد بحرانی ثبت می‌شود.",
              ]
            : [
                "پیام‌ها و فایل‌های جدید برای کلید عمومی مدیر بسته‌بندی می‌شوند و مشاهده مدیریتی امکان‌پذیر می‌شود.",
                "محتوای E2EE قبلی افشا نمی‌شود و همچنان برای مدیر غیرقابل خواندن است.",
                "نسخه‌های کلید قدیمی حذف نمی‌شوند.",
                "این تغییر به‌عنوان رویداد بحرانی ثبت می‌شود.",
              ]
        }
        onClose={() => setModeTarget(null)}
        onConfirm={(reason) => {
          const target = modeTarget;
          setModeTarget(null);
          if (!target) return;
          void setEncryptionMode(target, reason).then((result) => {
            if (result.ok) {
              pushToast({
                tone: "warning",
                title: "حالت رمزنگاری تغییر کرد",
                description: "فقط پیام‌ها و فایل‌های جدید از سیاست جدید پیروی می‌کنند.",
              });
            } else {
              pushToast({ tone: "error", title: "تغییر حالت رمزنگاری ناموفق", description: result.message });
            }
          });
        }}
      />
    </>
  );
}
