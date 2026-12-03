import { AreaChart, BarChart, Gauge } from "../components/charts";
import { Icon } from "../components/Icon";
import { Badge, Card, EmptyState, KeyValue, PageHeader, Progress, SectionHint } from "../components/primitives";
import {
  backupStatusLabels,
  healthStatusLabels,
  logResultLabels,
  providerStatusLabels,
} from "../i18n/fa";
import { formatBytes, formatDateTime, formatDuration, formatNumber, formatPercent, timeAgo } from "../lib/format";
import { routeHref } from "../lib/router";
import { useStore } from "../state/store";

const healthTone = (status: "healthy" | "degraded" | "down") =>
  status === "healthy" ? "ok" : status === "degraded" ? "warn" : "bad";

export function MonitoringPage() {
  const { state } = useStore();
  const healthy = state.health.filter((service) => service.status === "healthy").length;
  const degraded = state.health.filter((service) => service.status === "degraded").length;
  const down = state.health.filter((service) => service.status === "down").length;
  const latencies = state.health
    .map((service) => service.latencyMs)
    .filter((value): value is number => value !== null);
  const avgLatency = latencies.length
    ? Math.round(latencies.reduce((sum, value) => sum + value, 0) / latencies.length)
    : null;

  const defaultProvider = state.providers.find((provider) => provider.isDefault);
  const quotaPercent = defaultProvider?.quota
    ? Math.round((defaultProvider.quota.usedBytes / defaultProvider.quota.totalBytes) * 100)
    : null;

  const securityEvents = state.events.filter(
    (event) => event.type === "security.alert" || event.result === "denied" || event.severity === "critical",
  );
  const backupFailures = state.backups.filter((backup) => backup.status === "failed");
  const openIncidents = state.incidents.filter((incident) => incident.resolvedAt === null);

  return (
    <>
      <PageHeader
        title="نظارت و سلامت سامانه"
        description="وضعیت سرویس‌ها، تأخیر، خطاها، مصرف ظرفیت، رخدادهای امنیتی و تاریخچه حادثه."
        meta={
          <>
            <Badge tone={down > 0 ? "bad" : degraded > 0 ? "warn" : "ok"} dot>
              {down > 0 ? `${formatNumber(down)} سرویس قطع` : degraded > 0 ? `${formatNumber(degraded)} سرویس ناقص` : "همه سرویس‌ها سالم"}
            </Badge>
            <Badge tone="muted">بررسی هر {formatNumber(Number(state.settings.find((setting) => setting.id === "monitoring.probeIntervalMinutes")?.value ?? 5))} دقیقه</Badge>
          </>
        }
      />

      <div className="grid cols-4">
        <Card className="stat-card">
          <span className="stat-label">سرویس‌های سالم</span>
          <strong className="stat-value">{formatNumber(healthy)} / {formatNumber(state.health.length)}</strong>
          <span className="stat-meta">میانگین تأخیر: {avgLatency !== null ? `${formatNumber(avgLatency)}ms` : "—"}</span>
        </Card>
        <Card className="stat-card">
          <span className="stat-label">پشتیبان‌های ناموفق</span>
          <strong className="stat-value">{formatNumber(backupFailures.length)}</strong>
          <span className="stat-meta">{backupFailures[0] ? `آخرین: ${timeAgo(backupFailures[0].createdAt)}` : "بدون خطا"}</span>
        </Card>
        <Card className="stat-card">
          <span className="stat-label">رخدادهای امنیتی</span>
          <strong className="stat-value">{formatNumber(securityEvents.length)}</strong>
          <span className="stat-meta">از ابتدای نگهداری گزارش</span>
        </Card>
        <Card className="stat-card">
          <span className="stat-label">حادثه‌های باز</span>
          <strong className="stat-value">{formatNumber(openIncidents.length)}</strong>
          <span className="stat-meta">{openIncidents[0] ? openIncidents[0].summary : "حادثه باز وجود ندارد"}</span>
        </Card>
      </div>

      {down > 0 || degraded > 0 || (quotaPercent !== null && quotaPercent >= 85) ? (
        <div className="callout callout-warn">
          <Icon name="alertTriangle" size={18} />
          <div>
            هشدارهای فعال:
            {degraded > 0 ? ` ${formatNumber(degraded)} سرویس ناقص؛` : ""}
            {quotaPercent !== null && quotaPercent >= 85 ? ` مصرف فضای ذخیره‌سازی در ${formatNumber(quotaPercent)}٪؛` : ""}
            {openIncidents.length > 0 ? ` ${formatNumber(openIncidents.length)} حادثه باز؛` : ""} بررسی سرویس‌ها و ظرفیت را در
            دستور کار قرار دهید.
          </div>
        </div>
      ) : null}

      <div className="grid cols-2">
        <Card title="روند مصرف فضای ذخیره‌سازی" subtitle="تاریخچه اندازه‌گیری‌شده">
          {state.storageTrend.length > 0 ? (
            <AreaChart
              data={state.storageTrend}
              ariaLabel="نمودار روند مصرف فضای ذخیره‌سازی"
              formatValue={(value) => formatBytes(value)}
            />
          ) : (
            <EmptyState
              icon="activity"
              title="تاریخچه‌ای ثبت نشده است"
              description="API فعلی فقط وضعیت لحظه‌ای را گزارش می‌کند و سری زمانی مصرف را نگه نمی‌دارد."
            />
          )}
        </Card>
        <Card title="روند پیام‌ها" subtitle="تاریخچه اندازه‌گیری‌شده">
          {state.messageTrend.length > 0 ? (
            <BarChart data={state.messageTrend} ariaLabel="نمودار تعداد پیام‌ها" />
          ) : (
            <EmptyState
              icon="chat"
              title="تاریخچه‌ای ثبت نشده است"
              description="API فعلی سری زمانی روزانه پیام‌ها را ارائه نمی‌کند؛ فقط شمار کل و ۲۴ ساعت اخیر در دسترس است."
            />
          )}
        </Card>
      </div>

      <div className="split">
        <div className="stack">
          <Card title="سرویس‌ها" subtitle="آخرین بررسی، تأخیر و دسترس‌پذیری">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">سرویس</th>
                    <th scope="col">وضعیت</th>
                    <th scope="col">تأخیر</th>
                    <th scope="col">دسترس‌پذیری</th>
                    <th scope="col">آخرین بررسی</th>
                  </tr>
                </thead>
                <tbody>
                  {state.health.map((service) => (
                    <tr key={service.id}>
                      <td>
                        <strong className="small">{service.name}</strong>
                        <div className="muted tiny">{service.detail}</div>
                      </td>
                      <td>
                        <Badge tone={healthTone(service.status)} dot>
                          {healthStatusLabels[service.status]}
                        </Badge>
                      </td>
                      <td className="cell-muted">{service.latencyMs !== null ? `${formatNumber(service.latencyMs)}ms` : "—"}</td>
                      <td className="cell-muted">{service.uptimePercent !== null ? formatPercent(service.uptimePercent) : "اندازه‌گیری نشده"}</td>
                      <td className="cell-muted">{timeAgo(service.lastCheck)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card title="تاریخچه حادثه‌ها" subtitle="ثبت‌شده توسط نظارت">
            {state.incidents.length === 0 ? (
              <EmptyState
                icon="activity"
                title="تاریخچه حادثه در دسترس نیست"
                description="API فعلی تاریخچه حادثه و مدت بازیابی را نگه نمی‌دارد؛ فقط وضعیت فعلی سرویس‌ها گزارش می‌شود."
              />
            ) : (
              <ul className="timeline">
                {state.incidents.map((incident) => (
                  <li key={incident.id} className={incident.resolvedAt ? "timeline-ok" : "timeline-bad"}>
                    <p className="timeline-title">
                      {incident.service} — {incident.summary}
                    </p>
                    <p className="timeline-meta">
                      {formatDateTime(incident.startedAt)} · مدت: {formatDuration(incident.durationMinutes * 60)}
                      {incident.resolvedAt ? " · رفع شد" : " · در جریان"}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="رخدادهای امنیتی" subtitle="ورود ناموفق، رد دسترسی و رویدادهای بحرانی">
            {securityEvents.length === 0 ? (
              <EmptyState icon="shield" title="رخداد امنیتی فعالی نیست" />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th scope="col">زمان</th>
                      <th scope="col">عامل</th>
                      <th scope="col">رخداد</th>
                      <th scope="col">نتیجه</th>
                    </tr>
                  </thead>
                  <tbody>
                    {securityEvents.slice(0, 8).map((event) => (
                      <tr key={event.id}>
                        <td className="cell-muted">{timeAgo(event.at)}</td>
                        <td className="cell-muted small">{event.actor}</td>
                        <td>
                          <strong className="small">{event.target}</strong>
                          <div className="muted tiny">{event.detail}</div>
                        </td>
                        <td>
                          <Badge tone={event.result === "success" ? "ok" : event.result === "denied" ? "warn" : "bad"}>
                            {logResultLabels[event.result]}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="small" style={{ marginTop: 8 }}>
              <a href={routeHref("/logs")}>مشاهده همه گزارش‌ها</a>
            </p>
          </Card>
        </div>

        <div className="stack">
          <Card title="ظرفیت ذخیره‌سازی" subtitle="ارائه‌دهنده پیش‌فرض">
            {defaultProvider?.quota && quotaPercent !== null ? (
              <>
                <div className="row" style={{ justifyContent: "center", padding: "6px 0 12px" }}>
                  <Gauge percent={quotaPercent} label="مصرف فضا" caption={`${formatBytes(defaultProvider.quota.usedBytes)} / ${formatBytes(defaultProvider.quota.totalBytes)}`} />
                </div>
                <KeyValue
                  rows={[
                    { label: "ارائه‌دهنده", value: defaultProvider.name },
                    {
                      label: "فضای باقی‌مانده",
                      value: formatBytes(Math.max(0, defaultProvider.quota.totalBytes - defaultProvider.quota.usedBytes)),
                    },
                    {
                      label: "آستانه هشدار",
                      value: `${formatNumber(Number(state.settings.find((setting) => setting.id === "quota.warnPercent")?.value ?? 85))}٪`,
                    },
                  ]}
                />
              </>
            ) : (
              <EmptyState icon="cloud" title="سهمیه‌ای گزارش نشده است" />
            )}
          </Card>

          <Card title="هشدارهای ظرفیت ارائه‌دهنده‌ها">
            <ul className="activity-list">
              {state.providers.map((provider) => {
                const percent = provider.quota
                  ? Math.round((provider.quota.usedBytes / provider.quota.totalBytes) * 100)
                  : null;
                return (
                  <li key={provider.id}>
                    <span className={`activity-icon ${provider.status === "error" ? "icon-bad" : ""}`.trim()}>
                      <Icon name={provider.kind === "googleDrive" ? "cloud" : "database"} size={16} />
                    </span>
                    <div className="activity-body">
                      <p>{provider.name}</p>
                      <p className="muted">
                        {providerStatusLabels[provider.status]}
                        {percent !== null ? ` · ${formatNumber(percent)}٪ مصرف` : " · بدون سهمیه"}
                      </p>
                      {percent !== null ? (
                        <Progress value={percent} tone={percent >= 90 ? "bad" : percent >= 80 ? "warn" : "accent"} label={`مصرف ${provider.name}`} />
                      ) : null}
                    </div>
                    {percent !== null && percent >= 85 ? <Badge tone="warn">هشدار</Badge> : null}
                  </li>
                );
              })}
            </ul>
            <SectionHint>هشدار ظرفیت بر اساس آستانه تنظیمات محاسبه می‌شود و تغییر پیش‌فرض، فایل‌های موجود را جابه‌جا نمی‌کند.</SectionHint>
          </Card>

          <Card title="آخرین نسخه‌های پشتیبان">
            {state.backups.slice(0, 3).map((backup) => (
              <div key={backup.id} className="row between" style={{ padding: "6px 0", borderBottom: "1px solid var(--border)" }}>
                <div>
                  <div className="small">{formatDateTime(backup.createdAt)}</div>
                  <div className="muted tiny">
                    {backup.mode === "manual" ? "دستی" : "زمان‌بندی‌شده"} ·{" "}
                    {backup.status === "running" ? "در حال اجرا" : formatBytes(backup.sizeBytes)}
                  </div>
                </div>
                <Badge tone={backup.status === "success" ? "ok" : backup.status === "failed" ? "bad" : "warn"}>
                  {backupStatusLabels[backup.status]}
                </Badge>
              </div>
            ))}
            <p className="small" style={{ marginTop: 8 }}>
              <a href={routeHref("/backup")}>مدیریت پشتیبان‌ها</a>
            </p>
          </Card>
        </div>
      </div>
    </>
  );
}
