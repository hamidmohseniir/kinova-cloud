import { useState } from "react";
import { AreaChart, BarChart, Gauge } from "../components/charts";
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
}: {
  to: string;
  icon: IconName;
  tone?: "accent" | "warn" | "bad" | "info";
  label: string;
  value: string;
  hint: string;
}) {
  return (
    <a className="stat-card" href={routeHref(to)}>
      <div className="stat-top">
        <span className={`stat-icon tone-${tone ?? "accent"}`}>
          <Icon name={icon} size={20} />
        </span>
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
  const { state, pushToast, refresh, lastLoadedAt } = useStore();
  const [refreshing, setRefreshing] = useState(false);
  const activeMembers = state.members.filter((member) => member.status === "active");
  const onlineMembers = activeMembers.filter((member) => member.online).length;
  const activeDevices = state.devices.filter((device) => device.status === "active");
  const totalMessages = state.conversations.reduce((sum, conversation) => sum + conversation.messageCount, 0);
  const totalFilesBytes = state.files.reduce((sum, file) => sum + file.bytes, 0);
  const defaultProvider = state.providers.find((provider) => provider.isDefault) ?? state.providers[0];
  const totalQuota = defaultProvider?.quota?.totalBytes ?? null;
  const usedQuota = defaultProvider?.quota?.usedBytes ?? 0;
  const usedPercent = totalQuota ? Math.round((usedQuota / totalQuota) * 100) : 0;
  const lastBackup = state.backups[0];
  const lastBackupProvider = state.providers.find((provider) => provider.id === lastBackup?.destinationId);
  const alerts = state.events.filter((event) => event.severity !== "info").slice(0, 4);
  const activity = state.events.slice(0, 6);
  const degraded = state.health.filter((service) => service.status !== "healthy");
  const warnPercent = Number(state.settings.find((setting) => setting.id === "quota.warnPercent")?.value ?? 85);
  const perMemberGb = Number(state.settings.find((setting) => setting.id === "quota.perMemberGb")?.value ?? 0);
  const includeKeyRecords = Boolean(state.settings.find((setting) => setting.id === "backup.includeKeyRecords")?.value);

  const reload = async () => {
    if (refreshing) return;
    setRefreshing(true);
    await refresh();
    setRefreshing(false);
    pushToast({ tone: "info", title: "درخواست به‌روزرسانی ارسال شد", description: "وضعیت هر بخش پس از پاسخ API به‌روز می‌شود." });
  };

  return (
    <>
      <PageHeader
        title="داشبورد"
        description="نمای کلی سلامت سامانه، ظرفیت ذخیره‌سازی و فعالیت خانواده در یک نگاه."
        meta={
          <>
            <Badge tone={state.health.length === 0 ? "muted" : degraded.length > 0 ? "warn" : "ok"} dot>
              {state.health.length === 0
                ? "وضعیت سلامت در دسترس نیست"
                : degraded.length > 0
                  ? `${formatNumber(degraded.length)} سرویس نیازمند بررسی`
                  : "همه سرویس‌ها سالم"}
            </Badge>
            <span className="muted small">
              آخرین بارگذاری: {lastLoadedAt ? formatDateTime(lastLoadedAt) : "—"}
            </span>
          </>
        }
        actions={
          <Button icon="refresh" disabled={refreshing} onClick={() => void reload()}>
            {refreshing ? "در حال به‌روزرسانی…" : "به‌روزرسانی داده‌ها"}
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
        />
        <StatCard
          to="/devices"
          icon="devices"
          tone="info"
          label="دستگاه‌های متصل"
          value={formatNumber(activeDevices.length)}
          hint={`${formatNumber(state.devices.filter((device) => device.status === "revoked").length)} دستگاه لغوشده`}
        />
        <StatCard
          to="/conversations"
          icon="chat"
          label="مکالمات و پیام‌ها"
          value={formatNumber(totalMessages)}
          hint={`${formatNumber(state.conversations.length)} مکالمه فعال`}
        />
        <StatCard
          to="/files"
          icon="files"
          tone="warn"
          label="فایل‌های ذخیره‌شده"
          value={formatBytes(totalFilesBytes)}
          hint={`${formatNumber(state.files.length)} فایل در ${formatNumber(state.providers.filter((p) => p.status === "connected").length)} ارائه‌دهنده`}
        />
      </div>

      <div className="split">
        <Card
          className="chart-card"
          title="روند مصرف فضای ذخیره‌سازی"
          subtitle={`${defaultProvider?.name ?? "—"} · ${formatBytes(usedQuota)} از ${totalQuota ? formatBytes(totalQuota) : "نامحدود"}`}
          actions={<a className="link-inline" href={routeHref("/providers")}>مدیریت ذخیره‌سازی</a>}
        >
          {state.storageTrend.length > 0 ? (
            <AreaChart data={state.storageTrend} ariaLabel="نمودار رشد مصرف فضای ذخیره‌سازی" formatValue={formatBytes} />
          ) : (
            <EmptyState
              icon="activity"
              title="تاریخچه‌ای ثبت نشده است"
              description="API فعلی فقط مصرف لحظه‌ای را گزارش می‌کند و سری زمانی مصرف را نگه نمی‌دارد."
            />
          )}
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
              <p className="muted tiny">
                آستانه هشدار: {formatNumber(warnPercent)}٪
                {perMemberGb > 0 ? ` · سهمیه هر عضو: ${formatNumber(perMemberGb)} گیگابایت` : ""}
              </p>
            </div>
          </div>
        </Card>
      </div>

      <div className="split">
        <Card
          className="chart-card"
          title="فعالیت پیام‌رسانی"
          subtitle="روند روزانه پیام‌ها"
          actions={<a className="link-inline" href={routeHref("/conversations")}>مشاهده مکالمات</a>}
        >
          {state.messageTrend.length > 0 ? (
            <BarChart data={state.messageTrend} ariaLabel="نمودار تعداد پیام‌های روزانه" />
          ) : (
            <EmptyState
              icon="chat"
              title="تاریخچه‌ای ثبت نشده است"
              description="API فعلی شمار کل پیام‌ها را می‌دهد اما سری زمانی روزانه را نگه نمی‌دارد."
            />
          )}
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
                مقصد: {lastBackupProvider?.name ?? "—"} · حجم: {formatBytes(lastBackup.sizeBytes)} · رکورد کلید در
                پشتیبان: {includeKeyRecords ? "طبق تنظیمات شامل" : "طبق تنظیمات شامل نمی‌شود"}
              </p>
              <div className="row">
                <Badge tone={lastBackup.checksumOk === null ? "muted" : lastBackup.checksumOk ? "ok" : "bad"}>
                  {lastBackup.checksumOk === null ? "صحت بررسی نشده" : lastBackup.checksumOk ? "یکپارچگی تأیید شد" : "نامعتبر"}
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
        {activity.length === 0 ? (
          <EmptyState icon="activity" title="رخدادی ثبت نشده" description="گزارش حسابرسی خالی است یا هنوز بارگذاری نشده است." />
        ) : (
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
        )}
      </Card>
    </>
  );
}
