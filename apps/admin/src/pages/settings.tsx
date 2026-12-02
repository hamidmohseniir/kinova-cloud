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

const groupMeta: { id: string; label: string; icon: IconName; description: string }[] = [
  { id: "membership", label: "عضویت", icon: "users", description: "سیاست پذیرش اعضا و نقش پیش‌فرض" },
  { id: "invites", label: "دعوت‌نامه‌ها", icon: "link", description: "اعتبار و محدودیت دعوت دستگاه‌ها" },
  { id: "sessions", label: "نشست‌ها", icon: "monitor", description: "مهلت بی‌فعالیتی و ابطال نشست" },
  { id: "security", label: "امنیت", icon: "shield", description: "احراز هویت دومرحله‌ای و تأیید مجدد" },
  { id: "encryption", label: "رمزنگاری", icon: "key", description: "دوره چرخش کلید و هشدارهای رمزنگاری" },
  { id: "messaging", label: "پیام‌رسان", icon: "chat", description: "محدودیت‌ها و رفتار پیام‌ها" },
  { id: "media", label: "رسانه", icon: "image", description: "بارگذاری، پیش‌نمایش و فشرده‌سازی" },
  { id: "storage", label: "ذخیره‌سازی", icon: "cloud", description: "آستانه ظرفیت و بررسی صحت فایل" },
  { id: "backup", label: "پشتیبان‌گیری", icon: "backup", description: "زمان‌بندی، نسخه‌ها و کلید" },
  { id: "retention", label: "نگهداری داده", icon: "archive", description: "مدت نگهداری پیام و فایل" },
  { id: "notifications", label: "اعلان‌ها", icon: "bell", description: "هشدارهای ظرفیت و امنیت" },
  { id: "quotas", label: "سهمیه‌ها", icon: "database", description: "سقف کل و سهمیه هر عضو" },
  { id: "monitoring", label: "نظارت", icon: "activity", description: "فاصله بررسی سلامت و نگهداری گزارش" },
];

function sameValue(a: SettingItem["value"], b: SettingItem["value"]) {
  return String(a) === String(b);
}

export function SettingsPage() {
  const { state, updateSetting, setEncryptionMode, pushToast } = useStore();
  const [activeGroup, setActiveGroup] = useState("membership");
  const [drafts, setDrafts] = useState<Record<string, SettingItem["value"]>>({});
  const [modeTarget, setModeTarget] = useState<EncryptionMode | null>(null);

  const valueFor = (setting: SettingItem): SettingItem["value"] => {
    const draft = drafts[setting.id];
    return draft === undefined ? setting.value : draft;
  };
  const isDirty = (setting: SettingItem) => {
    const draft = drafts[setting.id];
    return draft !== undefined && !sameValue(draft, setting.value);
  };
  const dirtySettings = state.settings.filter(isDirty);
  const currentGroupSettings = state.settings.filter((setting) => setting.group === activeGroup);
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

  const saveGroup = () => {
    groupDirty.forEach((setting) => updateSetting(setting.id, valueFor(setting)));
    setDrafts((current) => {
      const next = { ...current };
      groupDirty.forEach((setting) => delete next[setting.id]);
      return next;
    });
    pushToast({ tone: "success", title: "تنظیمات ذخیره شد", description: "تغییرات در گزارش رویدادها ثبت شد." });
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
        description="۱۳ گروه تنظیمات با مقدار فعلی، وضعیت ذخیره‌نشده و هشدار برای موارد حساس."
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
              پیام‌ها و فایل‌های جدید برای کلید عمومی مدیر نیز بسته‌بندی می‌شوند؛ مشاهده محتوای مدیریتی با ثبت دلیل امکان‌پذیر
              است و همه مشاهده‌ها حسابرسی می‌شوند.
            </p>
            <ul className="plain-list small">
              <li>امکان بازیابی و مشاهده مدیریتی با دلیل ثبت‌شده</li>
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
              { label: "نسخه کلید عمومی مدیر", value: `v${formatNumber(state.key.version)}` },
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
        <Card title="گروه‌های تنظیمات" subtitle="۱۳ گروه">
          <nav className="settings-nav" aria-label="گروه‌های تنظیمات">
            {groupMeta.map((group) => {
              const settings = state.settings.filter((setting) => setting.group === group.id);
              const dirtyCount = settings.filter(isDirty).length;
              return (
                <button
                  key={group.id}
                  type="button"
                  className={`settings-nav-item ${activeGroup === group.id ? "is-active" : ""}`.trim()}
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
              <span>{groupMeta.find((group) => group.id === activeGroup)?.label}</span>
              {groupDirty.length > 0 ? <Badge tone="warn">{formatNumber(groupDirty.length)} تغییر</Badge> : null}
            </span>
          }
          subtitle={groupMeta.find((group) => group.id === activeGroup)?.description}
          actions={
            <div className="row" style={{ gap: 6 }}>
              <Button size="sm" variant="ghost" disabled={groupDirty.length === 0} onClick={resetGroup}>
                بازنشانی
              </Button>
              <Button size="sm" variant="primary" icon="check" disabled={groupDirty.length === 0} onClick={saveGroup}>
                ذخیره تغییرات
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
          if (modeTarget) {
            setEncryptionMode(modeTarget, reason);
            pushToast({
              tone: "warning",
              title: "حالت رمزنگاری تغییر کرد",
              description: "فقط پیام‌ها و فایل‌های جدید از سیاست جدید پیروی می‌کنند.",
            });
          }
          setModeTarget(null);
        }}
      />
    </>
  );
}
