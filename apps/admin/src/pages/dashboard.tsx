import { AreaChart, BarChart, Gauge, Sparkline } from "../components/charts";
import { Icon, type IconName } from "../components/Icon";
import { Badge, Button, Card, EmptyState, PageHeader, Progress } from "../components/primitives";
import { eventTypeLabels, healthStatusLabels } from "../i18n/fa";
import { formatBytes, formatDateTime, formatNumber, timeAgo } from "../lib/format";
import { routeHref } from "../lib/router";
import { useStore } from "../state/store";

function StatCard({
  to,
  icon,
  tone,
  label,
  value,
  hint,
  spark,
}: {
  to: string;
  icon: IconName;
  tone?: "accent" | "warn" | "bad" | "info";
  label: string;
  value: string;
  hint: string;
  spark?: number[];
}) {
  return (
    <a className="stat-card" href={routeHref(to)}>
      <div className="stat-top">
        <span className={`stat-icon tone-${tone ?? "accent"}`}>
          <Icon name={icon} size={20} />
        </span>
        {spark ? <Sparkline values={spark} tone={tone === "warn" || tone === "bad" ? "warn" : "accent"} /> : null}
      </div>
      <div>
        <p className="stat-label">{label}</p>
        <p className="stat-value">{value}</p>
        <p className="stat-hint">{hint}</p>
      </div>
    </a>
  );
}

export function DashboardPage() {
  const { state, pushToast } = useStore();
  const activeMembers = state.members.filter((member) => member.status === "active");
  const onlineMembers = activeMembers.filter((member) => member.online).length;
  const activeDevices = state.devices.filter((device) => device.status === "active");
  const totalMessages = state.conversations.reduce((sum, conversation) => sum + conversation.messageCount, 0);
  const totalFilesBytes = state.files.reduce((sum, file) => sum + file.bytes, 0);
  const defaultProvider = state.providers.find((provider) => provider.isDefault) ?? state.providers[0];
  const totalQuota = defaultProvider?.quota?.totalBytes ?? null;
  const usedQuota = defaultProvider?.quota?.usedBytes ?? 0;
  const usedPercent = totalQuota ? (usedQuota / totalQuota) * 100 : 0;
  const lastBackup = state.backups[0];
  const lastBackupProvider = state.providers.find((provider) => provider.id === lastBackup?.destinationId);
  const alerts = state.events.filter((event) => event.severity !== "info").slice(0, 4);
  const activity = state.events.slice(0, 6);
  const degraded = state.health.filter((service) => service.status !== "healthy");
  const storageSpark = state.storageTrend.map((point) => point.value);
  const messageSpark = state.messageTrend.map((point) => point.value);

  return (
    <>
      <PageHeader
        title="داشبورد"
        description="نمای کلی سلامت سامانه، ظرفیت ذخیره‌سازی و فعالیت خانواده در یک نگاه."
        meta={
          <>
            <Badge tone={degraded.length > 0 ? "warn" : "ok"} dot>
              {degraded.length > 0 ? `${formatNumber(degraded.length)} سرویس نیازمند بررسی` : "همه سرویس‌ها سالم"}
            </Badge>
            <span className="muted small">آخرین به‌روزرسانی: {formatDateTime(new Date().toISOString())}</span>
          </>
        }
        actions={
          <Button
            icon="refresh"
            onClick={() =>
              pushToast({
                tone: "info",
                title: "همگام‌سازی شبیه‌سازی شد",
                description: "در نسخه واقعی، داشبورد از API سلامت و آمار خوانده می‌شود.",
              })
            }
          >
            به‌روزرسانی داده‌ها
          </Button>
        }
      />

      <div className="grid cols-4">
        <StatCard
          to="/members"
          icon="users"
          label="اعضای فعال"
          value={formatNumber(activeMembers.length)}
          hint={`${formatNumber(onlineMembers)} نفر آنلاین · ${formatNumber(state.members.length)} کل اعضا`}
          spark={[3, 4, 4, 5, 5, activeMembers.length]}
        />
        <StatCard
          to="/devices"
          icon="devices"
          tone="info"
          label="دستگاه‌های متصل"
          value={formatNumber(activeDevices.length)}
          hint={`${formatNumber(state.devices.filter((device) => device.status === "revoked").length)} دستگاه لغوشده`}
          spark={[4, 5, 6, 7, 8, activeDevices.length]}
        />
        <StatCard
          to="/conversations"
          icon="chat"
          label="مکالمات و پیام‌ها"
          value={formatNumber(totalMessages)}
          hint={`${formatNumber(state.conversations.length)} مکالمه فعال`}
          spark={messageSpark.slice(-6)}
        />
        <StatCard
          to="/files"
          icon="files"
          tone="warn"
          label="فایل‌های ذخیره‌شده"
          value={formatBytes(totalFilesBytes)}
          hint={`${formatNumber(state.files.length)} فایل در ${formatNumber(state.providers.filter((p) => p.status === "connected").length)} ارائه‌دهنده`}
          spark={[2, 3, 5, 6, 8, 11]}
        />
      </div>

      <div className="split">
        <Card
          className="chart-card"
          title="روند مصرف فضای ذخیره‌سازی"
          subtitle={`${defaultProvider?.name ?? "—"} · ${formatBytes(usedQuota)} از ${totalQuota ? formatBytes(totalQuota) : "نامحدود"}`}
          actions={<a className="link-inline" href={routeHref("/providers")}>مدیریت ذخیره‌سازی</a>}
        >
          <AreaChart data={state.storageTrend} ariaLabel="نمودار رشد مصرف فضای ذخیره‌سازی در هشت هفته" formatValue={formatBytes} />
          <div className="chart-legend">
            <span>
              <span className="legend-dot" />
              مصرف تجمعی هفتگی
            </span>
            <span>میانگین رشد: ~۴۵۰ مگابایت در هفته</span>
          </div>
        </Card>

        <Card title="ظرفیت ذخیره‌سازی" subtitle="ارائه‌دهنده پیش‌فرض و سهمیه خانواده">
          <div className="row" style={{ gap: 18 }}>
            <Gauge percent={usedPercent} label="میزان مصرف" caption={`${formatBytes(usedQuota)} از ${totalQuota ? formatBytes(totalQuota) : "—"}`} />
            <div className="stack" style={{ flex: 1, gap: 10 }}>
              <div>
                <p className="muted small">ارائه‌دهنده پیش‌فرض</p>
                <p className="cell-strong">{defaultProvider?.name ?? "تعیین نشده"}</p>
              </div>
              <div>
                <p className="muted small">فضای باقی‌مانده</p>
                <p className="cell-strong">{totalQuota ? formatBytes(totalQuota - usedQuota) : "نامشخص"}</p>
              </div>
              <Progress value={usedPercent} label="میزان مصرف فضا" />
              <p className="muted tiny">آستانه هشدار: ۸۵٪ · سهمیه هر عضو: ۳ گیگابایت</p>
            </div>
          </div>
        </Card>
      </div>

      <div className="split">
        <Card
          className="chart-card"
          title="فعالیت پیام‌رسانی"
          subtitle="تعداد پیام‌های ارسال‌شده در ۱۴ روز گذشته"
          actions={<a className="link-inline" href={routeHref("/conversations")}>مشاهده مکالمات</a>}
        >
          <BarChart data={state.messageTrend} ariaLabel="نمودار تعداد پیام‌های روزانه" />
          <div className="chart-legend">
            <span>
              <span className="legend-dot" />
              پیام‌های روزانه
            </span>
            <span>اوج فعالیت: روز ۹</span>
          </div>
        </Card>

        <Card
          title="وضعیت سرویس‌ها"
          subtitle="آخرین بررسی سلامت"
          actions={<a className="link-inline" href={routeHref("/monitoring")}>نظارت کامل</a>}
        >
          <ul className="activity-list">
            {state.health.map((service) => (
              <li key={service.id}>
                <span className="activity-icon">
                  <Icon
                    name={
                      service.name === "پایگاه داده D1"
                        ? "database"
                        : service.name === "Google Drive"
                          ? "cloud"
                          : service.name === "پشتیبان‌گیری"
                            ? "backup"
                            : "activity"
                    }
                    size={16}
                  />
                </span>
                <div className="activity-body">
                  <div className="row-between">
                    <strong className="small">{service.name}</strong>
                    <Badge
                      tone={service.status === "healthy" ? "ok" : service.status === "degraded" ? "warn" : "bad"}
                      dot
                    >
                      {healthStatusLabels[service.status]}
                    </Badge>
                  </div>
                  <p className="muted">
                    {service.latencyMs !== null ? `${formatNumber(service.latencyMs)} میلی‌ثانیه` : "بدون اندازه‌گیری"} ·{" "}
                    {timeAgo(service.lastCheck)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="grid cols-2">
        <Card
          title="آخرین پشتیبان"
          subtitle="وضعیت پشتیبان‌گیری و بازیابی"
          actions={<a className="link-inline" href={routeHref("/backup")}>همه نسخه‌ها</a>}
        >
          {lastBackup ? (
            <div className="stack" style={{ gap: 10 }}>
              <div className="row-between">
                <strong>{formatDateTime(lastBackup.createdAt)}</strong>
                <Badge
                  tone={lastBackup.status === "success" ? "ok" : lastBackup.status === "failed" ? "bad" : "info"}
                  dot
                >
                  {lastBackup.status === "success" ? "موفق" : lastBackup.status === "failed" ? "ناموفق" : "در حال اجرا"}
                </Badge>
              </div>
              <p className="muted small">
                مقصد: {lastBackupProvider?.name ?? "—"} · حجم: {formatBytes(lastBackup.sizeBytes)} · شامل کلید
                مدیریتی: {lastBackup.includesKeys ? "بله" : "خیر"}
              </p>
              <div className="row">
                <Badge tone={lastBackup.checksumOk ? "ok" : "bad"}>
                  {lastBackup.checksumOk ? "یکپارچگی تأیید شد" : "نیازمند بررسی"}
                </Badge>
                <span className="muted tiny">
                  مدت اجرا: {formatNumber(Math.round(lastBackup.durationSeconds / 60))} دقیقه
                </span>
              </div>
            </div>
          ) : (
            <EmptyState title="پشتیبانی ثبت نشده" description="هنوز نسخه‌ای ایجاد نشده است." />
          )}
        </Card>

        <Card
          title="هشدارهای امنیتی و خطاها"
          subtitle="رخدادهای نیازمند توجه"
          actions={<a className="link-inline" href={routeHref("/logs")}>گزارش کامل</a>}
        >
          {alerts.length === 0 ? (
            <EmptyState icon="shieldCheck" title="هشداری وجود ندارد" description="همه رخدادهای اخیر در وضعیت عادی هستند." />
          ) : (
            <ul className="activity-list">
              {alerts.map((event) => (
                <li key={event.id}>
                  <span className="activity-icon" style={{ color: event.severity === "critical" ? "var(--bad)" : "var(--warn)" }}>
                    <Icon name={event.severity === "critical" ? "alertTriangle" : "alertCircle"} size={16} />
                  </span>
                  <div className="activity-body">
                    <p>
                      <strong>{eventTypeLabels[event.type] ?? event.type}</strong> — {event.target}
                    </p>
                    <p className="muted">
                      {timeAgo(event.at)} · {event.actor}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card title="فعالیت‌های اخیر" subtitle="آخرین عملیات اعضا و مدیر" actions={<a className="link-inline" href={routeHref("/logs")}>مشاهده همه</a>}>
        <ul className="activity-list">
          {activity.map((event) => (
            <li key={event.id}>
              <span className="activity-icon">
                <Icon
                  name={
                    event.type.startsWith("device")
                      ? "devices"
                      : event.type.startsWith("file")
                        ? "files"
                        : event.type.startsWith("backup")
                          ? "backup"
                          : event.type.startsWith("encryption")
                            ? "lock"
                            : event.type.startsWith("invite")
                              ? "qr"
                              : "activity"
                  }
                  size={16}
                />
              </span>
              <div className="activity-body">
                <p>{event.detail}</p>
                <p className="muted">
                  {event.actor} · {timeAgo(event.at)}
                </p>
              </div>
              <Badge tone={event.result === "success" ? "ok" : event.result === "denied" ? "warn" : "bad"}>
                {event.result === "success" ? "موفق" : event.result === "denied" ? "رد" : "ناموفق"}
              </Badge>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
