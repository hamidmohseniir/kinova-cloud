import { useState } from "react";
import { Icon } from "../components/Icon";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  KeyValue,
  Modal,
  PageHeader,
} from "../components/primitives";
import { logResultLabels, roleLabels } from "../i18n/fa";
import { formatDateTime, formatNumber, timeAgo } from "../lib/format";
import { routeHref } from "../lib/router";
import { useStore } from "../state/store";
import type { AdminSession } from "../state/types";

export function SecurityPage() {
  const { state, revokeSession, pushToast } = useStore();
  const [sessionTarget, setSessionTarget] = useState<AdminSession | null>(null);
  const [rotationOpen, setRotationOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const setting = (id: string) => state.settings.find((entry) => entry.id === id);
  const reauthTtl = Number(setting("security.reauthTtlMinutes")?.value ?? 0);
  const failedLimit = Number(setting("security.failedLoginLimit")?.value ?? 0);
  const adminMember = state.members.find((member) => member.id === state.admin.memberId);

  const failedLogins = state.loginHistory.filter((record) => record.result === "failed").length;
  const conversationTitle = (id: string) =>
    state.conversations.find((conversation) => conversation.id === id)?.title ?? id;

  const revoke = async (session: AdminSession) => {
    if (busy) return;
    setBusy(true);
    const result = await revokeSession(session.id);
    setBusy(false);
    setSessionTarget(null);
    if (result.ok) pushToast({ tone: "warning", title: "نشست ابطال شد", description: session.device });
    else pushToast({ tone: "error", title: "ابطال نشست ناموفق", description: result.message });
  };

  return (
    <>
      <PageHeader
        title="امنیت و دسترسی"
        description="وضعیت حساب مدیر، نشست‌ها، تاریخچه ورود، کلید مدیریتی، سیاست تأیید مجدد و گزارش دسترسی به محتوا."
        meta={
          <>
            <Badge tone="muted" dot>
              MFA در API فعلی پشتیبانی نمی‌شود
            </Badge>
            {failedLogins > 0 ? <Badge tone="warn">{formatNumber(failedLogins)} ورود ناموفق</Badge> : null}
          </>
        }
        actions={
          <Button
            variant="secondary"
            icon="lock"
            onClick={() =>
              pushToast({
                tone: "error",
                title: "تغییر رمز در این نسخه پشتیبانی نمی‌شود",
                description: "API فعلی امکان تغییر رمز مدیر را از پنل وب ارائه نمی‌دهد.",
              })
            }
          >
            تغییر رمز عبور
          </Button>
        }
      />

      <div className="grid cols-2">
        <Card title="وضعیت حساب مدیر">
          <KeyValue
            rows={[
              { label: "نام", value: state.admin.name },
              { label: "نقش مدیریتی", value: state.admin.role },
              { label: "نقش خانوادگی", value: adminMember ? roleLabels[adminMember.role] : "نامشخص" },
              { label: "ورود آخر", value: state.admin.lastLogin ? formatDateTime(state.admin.lastLogin) : "—" },
              { label: "احراز هویت دومرحله‌ای", value: <Badge tone="muted">پشتیبانی نمی‌شود</Badge> },
              { label: "تأیید مجدد عملیات حساس", value: <Badge tone="ok">الزامی در سرور</Badge> },
            ]}
          />
          <div className="row" style={{ gap: 8, marginTop: 10 }}>
            <a className="btn btn-ghost btn-sm" href={routeHref("/profile")}>
              <Icon name="user" size={15} />
              <span>پروفایل</span>
            </a>
            <a className="btn btn-ghost btn-sm" href={routeHref("/logs")}>
              <Icon name="list" size={15} />
              <span>گزارش رویدادها</span>
            </a>
          </div>
        </Card>

        <Card title="سیاست‌های امنیتی" subtitle="مقادیر واقعی از تنظیمات سرور">
          <KeyValue
            rows={[
              { label: "محدودیت ورود ناموفق", value: failedLimit > 0 ? `${formatNumber(failedLimit)} تلاش` : "نامشخص" },
              { label: "اعتبار تأیید مجدد", value: reauthTtl > 0 ? `${formatNumber(reauthTtl)} دقیقه` : "نامشخص" },
              { label: "الزام MFA", value: <Badge tone="muted">در API فعلی پشتیبانی نمی‌شود</Badge> },
              { label: "اعلان ورود از دستگاه جدید", value: <Badge tone="muted">در API فعلی پشتیبانی نمی‌شود</Badge> },
            ]}
          />
          <p className="muted small" style={{ marginTop: 8 }}>
            مقادیر قابل ویرایش در صفحه <a href={routeHref("/settings")}>تنظیمات و سیاست‌ها</a> قرار دارند.
          </p>
        </Card>
      </div>

      <Card
        title="کلید مدیریتی"
        subtitle="کلید عمومی برای بسته‌بندی محتوای مدیریت‌شده"
        actions={
          <Button size="sm" variant="secondary" icon="key" onClick={() => setRotationOpen(true)}>
            برنامه چرخش کلید
          </Button>
        }
      >
        <div className="grid cols-2">
          <KeyValue
            rows={[
              { label: "نسخه کلید", value: state.key.version > 0 ? `v${formatNumber(state.key.version)}` : "ثبت نشده" },
              { label: "وضعیت", value: state.key.version === 0 ? <Badge tone="muted">کلید مدیریتی ثبت نشده</Badge> : state.key.status === "ready" ? <Badge tone="ok">آماده</Badge> : <Badge tone="warn">در حال چرخش</Badge> },
              { label: "تاریخ ایجاد", value: state.key.createdAt ? formatDateTime(state.key.createdAt) : "—" },
              { label: "نسخه‌های پشتیبان کلید", value: `${formatNumber(state.key.backups)} نسخه` },
              { label: "آخرین بررسی سلامت کلید", value: state.key.lastVerified ? formatDateTime(state.key.lastVerified) : "—" },
            ]}
          />
          <div className="callout callout-warn">
            <Icon name="shield" size={18} />
            <div className="small">
              کلید خصوصی مدیر در Worker یا D1 ذخیره نمی‌شود و در این رابط نمایش داده نمی‌شود. چرخش کلید فقط با تأیید
              صریح و پس از اطمینان از پشتیبان‌گیری کلید عمومی انجام می‌شود. محتوای E2EE قدیمی با چرخش کلید افشا نمی‌شود.
            </div>
          </div>
        </div>
      </Card>

      <div className="split">
        <div className="stack">
          <Card title="نشست‌های فعال" subtitle="نشست جاری قابل لغو نیست">
            {state.sessions.length === 0 ? (
              <EmptyState icon="monitor" title="نشست فعالی نیست" />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th scope="col">دستگاه</th>
                      <th scope="col">موقعیت</th>
                      <th scope="col">آخرین فعالیت</th>
                      <th scope="col" aria-label="عملیات" />
                    </tr>
                  </thead>
                  <tbody>
                    {state.sessions.map((session) => (
                      <tr key={session.id}>
                        <td>
                          <strong className="small">{session.device}</strong>
                          <div className="muted tiny ltr-text">{session.ip}</div>
                        </td>
                        <td className="cell-muted small">
                          {session.location}
                          {session.current ? <Badge tone="accent">نشست جاری</Badge> : null}
                        </td>
                        <td className="cell-muted">{timeAgo(session.lastActive)}</td>
                        <td>
                          <div className="row-actions">
                            <Button
                              size="sm"
                              variant="ghost"
                              icon="logout"
                              disabled={session.current}
                              onClick={() => setSessionTarget(session)}
                            >
                              ابطال
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card title="تاریخچه ورود" subtitle="ورودهای ثبت‌شده توسط سرور">
            {state.loginHistory.length === 0 ? (
              <EmptyState icon="clock" title="ورودی ثبت نشده" description="تاریخچه ورود از API دریافت نشد یا خالی است." />
            ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">زمان</th>
                    <th scope="col">دستگاه</th>
                    <th scope="col">IP</th>
                    <th scope="col">نتیجه</th>
                    <th scope="col">توضیح</th>
                  </tr>
                </thead>
                <tbody>
                  {state.loginHistory.map((record) => (
                    <tr key={record.id}>
                      <td className="cell-muted">{formatDateTime(record.at)}</td>
                      <td className="cell-muted small">{record.device}</td>
                      <td className="cell-muted ltr-text small">{record.ip}</td>
                      <td>
                        <Badge tone={record.result === "success" ? "ok" : "bad"}>{logResultLabels[record.result]}</Badge>
                      </td>
                      <td className="cell-muted small">{record.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            )}
          </Card>
        </div>

        <div className="stack">
          <Card title="گزارش دسترسی مدیریتی" subtitle="رخدادهای دسترسی ثبت‌شده در حسابرسی">
            {state.adminAccess.length === 0 ? (
              <EmptyState
                icon="eye"
                title="دسترسی مدیریتی ثبت نشده"
                description="مشاهده محتوای مدیریتی از پنل وب در API فعلی پشتیبانی نمی‌شود؛ رخدادی ثبت نشده است."
              />
            ) : (
              <ul className="timeline">
                {state.adminAccess.map((entry) => (
                  <li key={entry.id} className="timeline-warn">
                    <p className="timeline-title">{conversationTitle(entry.conversationId)}</p>
                    <p className="timeline-meta">
                      {formatDateTime(entry.at)} · دلیل: {entry.reason}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="هشدارهای امنیتی">
            <ul className="plain-list small">
              <li>تغییر حالت رمزنگاری، بازیابی و لغو دستگاه از عملیات حساس‌اند و در سرور نیازمند تأیید مجدد و دلیل‌اند.</li>
              <li>احراز هویت دومرحله‌ای و اعلان ورود در API فعلی پشتیبانی نمی‌شوند.</li>
              <li>ابطال نشست بلافاصله اعمال می‌شود؛ ابطال دستگاه نیز توکن‌های فعال آن را باطل می‌کند.</li>
              <li>گزارش حسابرسی در سرور فقط-افزودنی است و از این رابط قابل ویرایش یا حذف نیست.</li>
            </ul>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={sessionTarget !== null}
        title="ابطال نشست"
        description={`نشست «${sessionTarget?.device ?? ""}» بسته می‌شود و کاربر باید دوباره وارد شود.`}
        confirmLabel="ابطال نشست"
        warnings={["این دستگاه باید مجدداً احراز هویت شود.", "عملیات در گزارش رویدادها ثبت می‌شود."]}
        onClose={() => setSessionTarget(null)}
        onConfirm={() => {
          if (sessionTarget) void revoke(sessionTarget);
        }}
      />

      <Modal open={rotationOpen} title="برنامه چرخش کلید" onClose={() => setRotationOpen(false)}>
        <p className="small">
          چرخش کلید مدیریتی در API فعلی پشتیبانی نمی‌شود و از این پنل انجام نمی‌گیرد. برنامه پیشنهادی برای مرحله بعد:
        </p>
        <ol className="help-steps">
          <li>پشتیبان‌گیری و راستی‌آزمایی کلید عمومی فعلی.</li>
          <li>تولید نسخه جدید کلید در محل امن مدیر (خارج از Worker و D1).</li>
          <li>ثبت تأیید مجدد مدیر و دلیل چرخش در گزارش حسابرسی.</li>
          <li>فعال‌سازی نسخه جدید برای محتوای تازه؛ نسخه‌های قدیمی برای محتوای قبلی حفظ می‌شوند.</li>
        </ol>
        <div className="callout callout-info">
          <Icon name="info" size={16} />
          <div className="small">چرخش کلید محتوای E2EE قدیمی را افشا نمی‌کند و نسخه‌های قبلی را حذف نمی‌کند.</div>
        </div>
      </Modal>
    </>
  );
}
