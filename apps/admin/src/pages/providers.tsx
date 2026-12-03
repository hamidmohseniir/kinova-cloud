import { useState } from "react";
import { Icon } from "../components/Icon";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  KeyValue,
  Modal,
  PageHeader,
  Progress,
  SectionHint,
} from "../components/primitives";
import { providerKindLabels, providerStatusLabels } from "../i18n/fa";
import { formatBytes, formatDateTime, formatNumber } from "../lib/format";
import { routeHref } from "../lib/router";
import { useStore } from "../state/store";
import type { Provider, ProviderKind } from "../state/types";

const capabilities: Record<ProviderKind, string[]> = {
  googleDrive: ["ذخیره فایل و رسانه", "همگام‌سازی پوشه", "سهمیه مصرفی قابل خواندن", "نیازمند اعتبارنامه OAuth در Backend"],
  r2: ["ذخیره فایل و رسانه", "بدون سهمیه ثابت (مبتنی بر مصرف)", "نیازمند اتصال Bucket در Backend", "در صورت تنظیم، قابل استفاده"],
  sftp: ["در این نسخه API پشتیبانی نمی‌شود", "نمی‌توان آن را متصل یا پیش‌فرض کرد"],
  s3: ["در این نسخه API پشتیبانی نمی‌شود", "نمی‌توان آن را متصل یا پیش‌فرض کرد"],
};

const statusTone = (provider: Provider) =>
  provider.status === "connected"
    ? "ok"
    : provider.status === "error"
      ? "bad"
      : provider.status === "unsupported"
        ? "warn"
        : "muted";

export function ProvidersPage() {
  const {
    state,
    setDefaultProvider,
    testProvider,
    connectProvider,
    disconnectProvider,
    pushToast,
  } = useStore();
  const [pendingDefault, setPendingDefault] = useState<Provider | null>(null);
  const [pendingDisconnect, setPendingDisconnect] = useState<Provider | null>(null);
  const [details, setDetails] = useState<Provider | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const fileStats = (providerId: string) => {
    const files = state.files.filter((file) => file.providerId === providerId);
    return { count: files.length, bytes: files.reduce((sum, file) => sum + file.bytes, 0) };
  };

  const runTest = async (provider: Provider) => {
    if (busyId) return;
    setBusyId(provider.id);
    const result = await testProvider(provider.id);
    setBusyId(null);
    if (result.ok) pushToast({ tone: "success", title: "اتصال موفق", description: `${provider.name} در دسترس است.` });
    else pushToast({ tone: "error", title: "تست اتصال ناموفق", description: result.message });
  };

  const runConnect = async (provider: Provider) => {
    if (busyId) return;
    setBusyId(provider.id);
    const result = await connectProvider(provider.id);
    setBusyId(null);
    if (result.ok) pushToast({ tone: "success", title: "اتصال برقرار شد", description: provider.name });
    else pushToast({ tone: "error", title: "اتصال ناموفق", description: result.message });
  };

  return (
    <>
      <PageHeader
        title="ارائه‌دهندگان فضای ذخیره‌سازی"
        description="اتصال، تست و انتخاب پیش‌فرض ارائه‌دهنده‌ها. هر ارائه‌دهنده قابلیت‌ها و محدودیت‌های خودش را دارد."
        meta={
          <>
            <Badge tone="ok">{formatNumber(state.providers.filter((entry) => entry.status === "connected").length)} متصل</Badge>
            {state.providers.some((entry) => entry.status === "error") ? <Badge tone="bad" dot>خطای اتصال</Badge> : null}
          </>
        }
        actions={
          <a className="btn btn-ghost btn-md" href={routeHref("/files")}>
            <Icon name="files" size={16} />
            <span>مشاهده فایل‌ها</span>
          </a>
        }
      />

      <SectionHint>
        تغییر ارائه‌دهنده پیش‌فرض فقط مقصد بارگذاری‌های جدید را تغییر می‌دهد؛ فایل‌های موجود جابه‌جا نمی‌شوند و باید از
        بخش فایل‌ها به‌صورت کنترل‌شده مهاجرت داده شوند. تغییر پیش‌فرض بر رمزنگاری و کلیدها اثری ندارد.
      </SectionHint>

      <div className="grid cols-2">
        {state.providers.map((provider) => {
          const stats = fileStats(provider.id);
          const percent = provider.quota
            ? Math.round((provider.quota.usedBytes / provider.quota.totalBytes) * 100)
            : null;
          const testing = busyId === provider.id;
          const unsupported = provider.status === "unsupported";
          return (
            <Card
              key={provider.id}
              title={
                <span className="row" style={{ gap: 8 }}>
                  <Icon
                    name={provider.kind === "googleDrive" ? "cloud" : provider.kind === "sftp" ? "server" : "database"}
                    size={18}
                  />
                  <span>{provider.name}</span>
                  {provider.isDefault ? <Badge tone="accent">پیش‌فرض</Badge> : null}
                </span>
              }
              subtitle={providerKindLabels[provider.kind]}
              actions={<Badge tone={statusTone(provider)} dot>{providerStatusLabels[provider.status]}</Badge>}
            >
              <div className="stack" style={{ gap: 10 }}>
                <KeyValue
                  rows={[
                    { label: "مسیر", value: <span className="ltr-text mono small">{provider.path}</span> },
                    { label: "آخرین بررسی", value: formatDateTime(provider.lastCheck) },
                    { label: "فایل‌های ذخیره‌شده", value: `${formatNumber(stats.count)} فایل · ${formatBytes(stats.bytes)}` },
                    {
                      label: "سهمیه",
                      value: provider.quota
                        ? `${formatBytes(provider.quota.usedBytes)} از ${formatBytes(provider.quota.totalBytes)}`
                        : "بدون سهمیه خودکار",
                    },
                  ]}
                />

                {provider.quota && percent !== null ? (
                  <Progress value={percent} tone={percent >= 90 ? "bad" : percent >= 80 ? "warn" : "accent"} label={`مصرف ${provider.name}`} />
                ) : null}

                {provider.error ? (
                  <div className="callout callout-error">
                    <Icon name="alertCircle" size={16} />
                    <div className="small">{provider.error}</div>
                  </div>
                ) : null}

                <p className="muted small">{provider.note}</p>

                <div className="actions" style={{ justifyContent: "flex-start", marginTop: 4 }}>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="refresh"
                    disabled={testing || unsupported}
                    onClick={() => void runTest(provider)}
                  >
                    {testing ? "در حال تست…" : "تست اتصال"}
                  </Button>
                  {provider.status === "connected" ? (
                    <Button size="sm" variant="ghost" icon="x" disabled={busyId !== null} onClick={() => setPendingDisconnect(provider)}>
                      قطع اتصال
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="primary"
                      icon="check"
                      disabled={testing || unsupported}
                      onClick={() => void runConnect(provider)}
                    >
                      {testing ? "در حال اتصال…" : "اتصال"}
                    </Button>
                  )}
                  {!provider.isDefault ? (
                    <Button
                      size="sm"
                      variant="subtle"
                      icon="checkCircle"
                      disabled={provider.status !== "connected" || busyId !== null}
                      onClick={() => setPendingDefault(provider)}
                    >
                      پیش‌فرض
                    </Button>
                  ) : null}
                  <Button size="sm" variant="ghost" icon="info" onClick={() => setDetails(provider)}>
                    قابلیت‌ها
                  </Button>
                </div>
              </div>
            </Card>
          );
        })}
      </div>

      <Modal open={details !== null} title={details?.name ?? ""} description={details ? providerKindLabels[details.kind] : undefined} onClose={() => setDetails(null)}>
        {details ? (
          <>
            <h3 className="small-heading">قابلیت‌های این ارائه‌دهنده</h3>
            <ul className="plain-list">
              {capabilities[details.kind].map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <div className="callout callout-info">
              <Icon name="info" size={16} />
              <div className="small">
                قابلیت ارائه‌دهنده‌ها یکسان فرض نشده است. پیش از تغییر پیش‌فرض، از پشتیبانی مسیر، سهمیه و دسترسی مطمئن
                شوید. اعتبارنامه‌ها فقط در Backend نگهداری می‌شوند و در این رابط نمایش داده نمی‌شوند.
              </div>
            </div>
          </>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={pendingDefault !== null}
        title="تغییر ارائه‌دهنده پیش‌فرض"
        description={`${pendingDefault?.name ?? ""} مقصد پیش‌فرض بارگذاری‌های جدید خواهد شد.`}
        confirmLabel="تعیین پیش‌فرض"
        tone="primary"
        warnings={[
          "فایل‌های موجود به‌صورت خودکار جابه‌جا نمی‌شوند.",
          "تغییر پیش‌فرض در گزارش رویدادها ثبت می‌شود.",
          "این تغییر بر رمزنگاری پیام‌ها اثری ندارد.",
        ]}
        onClose={() => setPendingDefault(null)}
        onConfirm={() => {
          const target = pendingDefault;
          setPendingDefault(null);
          if (!target) return;
          void setDefaultProvider(target.id).then((result) => {
            if (result.ok) {
              pushToast({ tone: "success", title: "ارائه‌دهنده پیش‌فرض تغییر کرد", description: target.name });
            } else {
              pushToast({ tone: "error", title: "تغییر پیش‌فرض ناموفق", description: result.message });
            }
          });
        }}
      />

      <ConfirmDialog
        open={pendingDisconnect !== null}
        title="قطع اتصال ارائه‌دهنده"
        description={`${pendingDisconnect?.name ?? ""} از دسترس خارج می‌شود.`}
        confirmLabel="قطع اتصال"
        warnings={[
          pendingDisconnect?.isDefault ? "این ارائه‌دهنده پیش‌فرض است؛ پس از قطع، بارگذاری جدید نیازمند انتخاب مقصد دیگری است." : "فایل‌های موجود روی این ارائه‌دهنده تا زمان اتصال مجدد غیرقابل دسترس خواهند بود.",
          "این عملیات در گزارش رویدادها ثبت می‌شود.",
        ]}
        onClose={() => setPendingDisconnect(null)}
        onConfirm={() => {
          const target = pendingDisconnect;
          setPendingDisconnect(null);
          if (!target) return;
          void disconnectProvider(target.id).then((result) => {
            if (result.ok) pushToast({ tone: "warning", title: "اتصال قطع شد", description: target.name });
            else pushToast({ tone: "error", title: "قطع اتصال ناموفق", description: result.message });
          });
        }}
      />
    </>
  );
}
