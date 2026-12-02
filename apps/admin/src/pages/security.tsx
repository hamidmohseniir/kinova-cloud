import { useState } from "react";
import { Icon } from "../components/Icon";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Field,
  KeyValue,
  Modal,
  PageHeader,
  Toggle,
} from "../components/primitives";
import { logResultLabels } from "../i18n/fa";
import { formatDateTime, formatNumber, timeAgo } from "../lib/format";
import { routeHref } from "../lib/router";
import { useStore } from "../state/store";
import type { AdminSession } from "../state/types";

function passwordIssue(value: string) {
  if (value.length < 8) return "رمز جدید باید حداقل ۸ نویسه باشد.";
  if (!/[A-Za-z]/.test(value) || !/[0-9]/.test(value)) return "رمز جدید باید شامل حرف و عدد باشد.";
  return null;
}

export function SecurityPage() {
  const { state, revokeSession, updateSetting, pushToast } = useStore();
  const [sessionTarget, setSessionTarget] = useState<AdminSession | null>(null);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [rotationOpen, setRotationOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordTouched, setPasswordTouched] = useState(false);

  const setting = (id: string) => state.settings.find((entry) => entry.id === id);
  const reauth = Boolean(setting("security.reauthSensitive")?.value);
  const mfa = Boolean(setting("security.requireAdminMfa")?.value);
  const loginAlert = Boolean(setting("security.loginAlert")?.value);

  const newPasswordError = passwordIssue(newPassword);
  const mismatch = confirmPassword.length > 0 && confirmPassword !== newPassword;
  const passwordValid = currentPassword.length > 0 && !newPasswordError && !mismatch && confirmPassword.length > 0;

  const toggleSetting = (id: string, title: string) => (checked: boolean) => {
    updateSetting(id, checked);
    pushToast({ tone: "warning", title: `«${title}» به‌روزرسانی شد`, description: "تغییر تنظیمات امنیتی در گزارش حسابرسی ثبت شد." });
  };

  const failedLogins = state.loginHistory.filter((record) => record.result === "failed").length;
  const conversationTitle = (id: string) =>
    state.conversations.find((conversation) => conversation.id === id)?.title ?? id;

  return (
    <>
      <PageHeader
        title="امنیت و دسترسی"
        description="وضعیت حساب مدیر، نشست‌ها، تاریخچه ورود، کلید مدیریتی، سیاست تأیید مجدد و گزارش دسترسی به محتوا."
        meta={
          <>
            <Badge tone={state.admin.mfaEnabled ? "ok" : "bad"} dot>
              {state.admin.mfaEnabled ? "MFA فعال" : "MFA غیرفعال"}
            </Badge>
            {failedLogins > 0 ? <Badge tone="warn">{formatNumber(failedLogins)} ورود ناموفق</Badge> : null}
          </>
        }
        actions={
          <Button variant="primary" icon="lock" onClick={() => setPasswordOpen(true)}>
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
              { label: "نقش خانوادگی", value: "عضو عادی خانواده" },
              { label: "ورود آخر", value: formatDateTime(state.admin.lastLogin) },
              { label: "احراز هویت دومرحله‌ای", value: mfa ? <Badge tone="ok">الزامی</Badge> : <Badge tone="warn">اختیاری</Badge> },
              { label: "تأیید مجدد عملیات حساس", value: reauth ? <Badge tone="ok">فعال</Badge> : <Badge tone="bad">غیرفعال</Badge> },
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

        <Card title="سیاست‌های امنیتی" subtitle="ذخیره فوری با ثبت در گزارش">
          <div className="stack">
            <div className="setting-row">
              <div className="setting-text">
                <strong className="small">الزام MFA برای مدیر</strong>
                <p className="muted small">ورود مدیر بدون عامل دوم مجاز نباشد.</p>
              </div>
              <Toggle checked={mfa} label="الزام MFA" onChange={toggleSetting("security.requireAdminMfa", "الزام MFA")} />
            </div>
            <div className="setting-row">
              <div className="setting-text">
                <strong className="small">تأیید مجدد برای عملیات حساس</strong>
                <p className="muted small">مشاهده محتوا، تغییر رمزنگاری و بازیابی نیازمند احراز هویت مجدد است.</p>
              </div>
              <Toggle checked={reauth} label="تأیید مجدد" onChange={toggleSetting("security.reauthSensitive", "تأیید مجدد")} />
            </div>
            <div className="setting-row">
              <div className="setting-text">
                <strong className="small">اعلان ورود از دستگاه جدید</strong>
                <p className="muted small">برای هر ورود ناشناس به مدیر اطلاع داده شود.</p>
              </div>
              <Toggle checked={loginAlert} label="اعلان ورود" onChange={toggleSetting("security.loginAlert", "اعلان ورود")} />
            </div>
          </div>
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
              { label: "نسخه کلید", value: `v${formatNumber(state.key.version)}` },
              { label: "وضعیت", value: state.key.status === "ready" ? <Badge tone="ok">آماده</Badge> : <Badge tone="warn">در حال چرخش</Badge> },
              { label: "تاریخ ایجاد", value: formatDateTime(state.key.createdAt) },
              { label: "نسخه‌های پشتیبان", value: `${formatNumber(state.key.backups)} نسخه` },
              { label: "آخرین بررسی سلامت کلید", value: formatDateTime(state.key.lastVerified) },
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

          <Card title="تاریخچه ورود" subtitle="۱۰ ورود آخر">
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
          </Card>
        </div>

        <div className="stack">
          <Card title="گزارش دسترسی مدیریتی" subtitle="هر مشاهده محتوا با دلیل ثبت می‌شود">
            {state.adminAccess.length === 0 ? (
              <EmptyState icon="eye" title="دسترسی ثبت نشده است" description="هنوز محتوایی توسط مدیر مشاهده نشده است." />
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
              <li>تغییر حالت رمزنگاری و مشاهده محتوای مدیریتی از عملیات حساس هستند و نیازمند تأیید مجدد‌اند.</li>
              <li>در صورت غیرفعال‌بودن MFA، ورود مدیر با رمز تنها انجام می‌شود؛ فعال‌سازی آن توصیه می‌شود.</li>
              <li>ابطال نشست‌ها بلافاصله اعمال می‌شود؛ ابطال دستگاه نیز توکن‌های فعال را باطل می‌کند.</li>
              <li>گزارش‌های حسابرسی فقط-افزودنی طراحی می‌شوند تا قابل دستکاری نباشند.</li>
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
          if (sessionTarget) {
            revokeSession(sessionTarget.id);
            pushToast({ tone: "warning", title: "نشست ابطال شد", description: sessionTarget.device });
          }
          setSessionTarget(null);
        }}
      />

      <Modal
        open={passwordOpen}
        title="تغییر رمز عبور"
        description="در نسخه واقعی این عملیات پس از احراز هویت مجدد انجام می‌شود."
        onClose={() => setPasswordOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setPasswordOpen(false)}>
              انصراف
            </Button>
            <Button
              variant="primary"
              disabled={!passwordValid}
              onClick={() => {
                setPasswordTouched(true);
                if (!passwordValid) return;
                setPasswordOpen(false);
                setCurrentPassword("");
                setNewPassword("");
                setConfirmPassword("");
                setPasswordTouched(false);
                pushToast({
                  tone: "warning",
                  title: "درخواست تغییر رمز ثبت شد",
                  description: "در نسخه واقعی پس از تأیید مجدد، نشست‌های دیگر باطل می‌شوند.",
                });
              }}
            >
              ثبت تغییر
            </Button>
          </>
        }
      >
        <Field label="رمز فعلی" htmlFor="current-password" required>
          <input
            id="current-password"
            className="input ltr-input"
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
            onBlur={() => setPasswordTouched(true)}
          />
        </Field>
        <Field
          label="رمز جدید"
          htmlFor="new-password"
          required
          error={passwordTouched && newPasswordError ? newPasswordError : undefined}
          help="حداقل ۸ نویسه شامل حرف و عدد."
        >
          <input
            id="new-password"
            className="input ltr-input"
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            onBlur={() => setPasswordTouched(true)}
          />
        </Field>
        <Field
          label="تکرار رمز جدید"
          htmlFor="confirm-password"
          required
          error={mismatch ? "تکرار رمز مطابقت ندارد." : undefined}
        >
          <input
            id="confirm-password"
            className="input ltr-input"
            type="password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            onBlur={() => setPasswordTouched(true)}
          />
        </Field>
        <div className="callout callout-warn">
          <Icon name="alertTriangle" size={16} />
          <div className="small">
            بر اساس تنظیمات فعلی، با تغییر رمز، همه نشست‌های دیگر باطل می‌شوند. مبلغ یا اطلاعات حساسی در این فرم ذخیره
            نمی‌شود.
          </div>
        </div>
      </Modal>

      <Modal open={rotationOpen} title="برنامه چرخش کلید" onClose={() => setRotationOpen(false)}>
        <p className="small">
          چرخش کلید مدیریتی یک عملیات زیرساختی است که در این نمونه رابط کاربری انجام نمی‌شود. برنامه پیشنهادی برای نسخه
          واقعی:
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
