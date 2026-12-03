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
  SectionHint,
} from "../components/primitives";
import { backupStatusLabels } from "../i18n/fa";
import { formatBytes, formatDateTime, formatDuration, formatNumber } from "../lib/format";
import { routeHref } from "../lib/router";
import { useStore } from "../state/store";
import type { Backup } from "../state/types";

const restoreScopes = ["settings"];
const restoreScopeLabels: Record<string, string> = { settings: "تنظیمات سامانه" };

export function BackupPage() {
  const { state, runBackup, verifyBackup, deleteBackup, recordRestore, pushToast } = useStore();
  const [restoreTarget, setRestoreTarget] = useState<Backup | null>(null);
  const [restoreScope, setRestoreScope] = useState<string[]>(["settings"]);
  const [restoreReason, setRestoreReason] = useState("");
  const [restoreTouched, setRestoreTouched] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Backup | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const setting = (id: string) => state.settings.find((entry) => entry.id === id);
  const keepCopies = Number(setting("backup.keepCopies")?.value ?? 5);
  const includeKeyRecords = Boolean(setting("backup.includeKeyRecords")?.value);
  const defaultProvider = state.providers.find((entry) => entry.isDefault);
  const running = state.backups.some((entry) => entry.status === "running");
  const lastSuccess = state.backups.find((entry) => entry.status === "success");
  const encryptedKeyBackups = state.key.backups;

  const providerName = (id: string) => state.providers.find((entry) => entry.id === id)?.name ?? "نامشخص";

  const reasonValid = restoreReason.trim().length >= 3;
  const canSubmitRestore = reasonValid && restoreScope.length > 0;

  const executeBackup = async () => {
    if (running || busy) return;
    setBusy("run");
    const result = await runBackup();
    setBusy(null);
    if (result.ok) {
      pushToast({ tone: "success", title: "پشتیبان‌گیری اجرا شد", description: "نتیجه از API نصب خوانده شد." });
    } else {
      pushToast({ tone: "error", title: "اجرای پشتیبان ناموفق", description: result.message });
    }
  };

  const executeVerify = async (id: string) => {
    if (busy) return;
    setBusy(`verify-${id}`);
    const result = await verifyBackup(id);
    setBusy(null);
    if (result.ok) pushToast({ tone: "success", title: "صحت نسخه تأیید شد" });
    else pushToast({ tone: "error", title: "بررسی صحت ناموفق", description: result.message });
  };

  const executeRestore = async () => {
    setRestoreTouched(true);
    if (!canSubmitRestore || !restoreTarget || busy) return;
    setBusy(`restore-${restoreTarget.id}`);
    const result = await recordRestore(restoreTarget.id, restoreReason);
    setBusy(null);
    if (result.ok) {
      setRestoreTarget(null);
      pushToast({
        tone: "warning",
        title: "بازیابی تنظیمات انجام شد",
        description: "فقط دامنه تنظیمات بازیابی شد؛ برای سایر دامنه‌ها API فعلی پشتیبانی نمی‌کند.",
      });
    } else {
      pushToast({ tone: "error", title: "بازیابی ناموفق", description: result.message });
    }
  };

  const executeDelete = async () => {
    if (!deleteTarget || busy) return;
    setBusy(`delete-${deleteTarget.id}`);
    const result = await deleteBackup(deleteTarget.id);
    setBusy(null);
    setDeleteTarget(null);
    if (result.ok) pushToast({ tone: "warning", title: "نسخه پشتیبان حذف شد" });
    else pushToast({ tone: "error", title: "حذف ناموفق", description: result.message });
  };

  return (
    <>
      <PageHeader
        title="پشتیبان‌گیری و بازیابی"
        description="اجرای پشتیبان، بررسی صحت و بازیابی دامنه تنظیمات از API نصب."
        meta={
          <>
            <Badge tone={running ? "warn" : "ok"} dot>
              {running ? "پشتیبان در حال اجرا" : "آماده"}
            </Badge>
            <Badge tone="muted">{formatNumber(state.backups.length)} نسخه</Badge>
          </>
        }
        actions={
          <>
            <a className="btn btn-ghost btn-md" href={routeHref("/settings")}>
              <Icon name="sliders" size={16} />
              <span>تنظیمات پشتیبان</span>
            </a>
            <Button
              variant="primary"
              icon="backup"
              disabled={running || busy === "run"}
              onClick={() => void executeBackup()}
            >
              {busy === "run" ? "در حال اجرا…" : "اجرای پشتیبان دستی"}
            </Button>
          </>
        }
      />

      <div className="grid cols-2">
        <Card title="سیاست فعلی" subtitle="بر اساس تنظیمات سیستم">
          <KeyValue
            rows={[
              { label: "زمان‌بندی خودکار", value: <Badge tone="warn">در API فعلی پشتیبانی نمی‌شود</Badge> },
              { label: "نسخه‌های نگهداری‌شده", value: `${formatNumber(keepCopies)} نسخه` },
              {
                label: "رکورد کلیدهای مدیریتی در پشتیبان",
                value: includeKeyRecords ? <Badge tone="warn">شامل می‌شود</Badge> : <Badge tone="ok">شامل نمی‌شود</Badge>,
              },
              { label: "مقصد پیش‌فرض", value: defaultProvider?.name ?? "تعیین نشده" },
              {
                label: "آخرین پشتیبان موفق",
                value: lastSuccess ? formatDateTime(lastSuccess.createdAt) : "ندارد",
              },
            ]}
          />
          <SectionHint>
            زمان‌بند خودکار در این نسخه API وجود ندارد و پشتیبان فقط به‌صورت دستی اجرا می‌شود. سیاست نگهداری
            نسخه‌ها از تنظیمات خوانده می‌شود.
          </SectionHint>
        </Card>

        <Card title="بازیابی و کلیدها" subtitle="پیش‌نیاز بازیابی داده‌های رمزنگاری‌شده">
          <div className="stack" style={{ gap: 10 }}>
            <KeyValue
              rows={[
                { label: "نسخه کلید عمومی مدیر", value: state.key.version > 0 ? `v${formatNumber(state.key.version)}` : "ثبت نشده" },
                { label: "وضعیت کلید", value: state.key.status === "ready" ? "ثبت‌شده" : "در حال چرخش" },
                { label: "نسخه‌های پشتیبان کلید (خارج از سرور)", value: `${formatNumber(encryptedKeyBackups)} نسخه` },
                { label: "دامنه بازیابی این نسخه", value: "تنظیمات سامانه" },
              ]}
            />
            <div className="callout callout-info">
              <Icon name="key" size={16} />
              <div className="small">
                کلید خصوصی مدیر هرگز در Worker یا D1 ذخیره نمی‌شود. در API فعلی بازیابی فقط برای دامنه تنظیمات
                پشتیبانی می‌شود؛ بازیابی پیام‌ها، فایل‌ها و دستگاه‌ها در دسترس نیست و به کلید خصوصی مدیر و ابزار
                کلاینت نیاز دارد.
              </div>
            </div>
          </div>
        </Card>
      </div>

      <Card title="تاریخچه پشتیبان‌ها" subtitle="وضعیت، حجم، صحت و عملیات هر نسخه">
        {state.backups.length === 0 ? (
          <EmptyState icon="backup" title="هنوز پشتیبانی ساخته نشده است" description="یک پشتیبان دستی اجرا کنید." />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">نسخه</th>
                  <th scope="col">نوع</th>
                  <th scope="col">مقصد</th>
                  <th scope="col">حجم</th>
                  <th scope="col">مدت</th>
                  <th scope="col">صحت</th>
                  <th scope="col">وضعیت</th>
                  <th scope="col" aria-label="عملیات" />
                </tr>
              </thead>
              <tbody>
                {state.backups.map((backup) => (
                  <tr key={backup.id}>
                    <td>
                      <strong className="small">{formatDateTime(backup.createdAt)}</strong>
                      <div className="muted tiny ltr-text">{backup.id}</div>
                    </td>
                    <td className="cell-muted">{backup.mode === "manual" ? "دستی" : "زمان‌بندی‌شده"}</td>
                    <td className="cell-muted small">{providerName(backup.destinationId)}</td>
                    <td className="cell-muted">{backup.status === "running" ? "—" : formatBytes(backup.sizeBytes)}</td>
                    <td className="cell-muted">{backup.status === "running" ? "—" : formatDuration(backup.durationSeconds)}</td>
                    <td>
                      {backup.checksumOk === null ? (
                        <Badge tone="muted">بررسی نشده</Badge>
                      ) : backup.checksumOk ? (
                        <Badge tone="ok">تأییدشده</Badge>
                      ) : (
                        <Badge tone="bad">نامعتبر</Badge>
                      )}
                    </td>
                    <td>
                      <Badge tone={backup.status === "success" ? "ok" : backup.status === "failed" ? "bad" : "warn"} dot>
                        {backupStatusLabels[backup.status]}
                      </Badge>
                    </td>
                    <td>
                      <div className="row-actions">
                        {backup.status === "success" ? (
                          <>
                            <Button
                              size="sm"
                              variant="ghost"
                              icon="checkCircle"
                              disabled={backup.checksumOk === true || busy === `verify-${backup.id}`}
                              onClick={() => void executeVerify(backup.id)}
                            >
                              {busy === `verify-${backup.id}` ? "در حال بررسی…" : "بررسی صحت"}
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              icon="refresh"
                              disabled={busy !== null}
                              onClick={() => {
                                setRestoreTarget(backup);
                                setRestoreScope(["settings"]);
                                setRestoreReason("");
                                setRestoreTouched(false);
                              }}
                            >
                              بازیابی
                            </Button>
                          </>
                        ) : null}
                        <Button size="sm" variant="ghost" icon="trash" disabled={backup.status === "running"} onClick={() => setDeleteTarget(backup)}>
                          حذف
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

      <Modal
        open={restoreTarget !== null}
        title="بازیابی انتخابی"
        description={restoreTarget ? `از نسخه ${formatDateTime(restoreTarget.createdAt)}` : undefined}
        onClose={() => setRestoreTarget(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRestoreTarget(null)}>
              انصراف
            </Button>
            <Button
              variant="danger"
              disabled={!canSubmitRestore || busy !== null}
              onClick={() => void executeRestore()}
            >
              {busy ? "در حال بازیابی…" : "تأیید و بازیابی تنظیمات"}
            </Button>
          </>
        }
      >
        <div className="callout callout-warn" style={{ marginBottom: 12 }}>
          <Icon name="alertTriangle" size={18} />
          <div>
            بازیابی فقط دامنه «تنظیمات سامانه» را بازنویسی می‌کند. بازیابی پیام‌ها، فایل‌ها یا دستگاه‌ها در API فعلی
            پشتیبانی نمی‌شود. عملیات نیازمند تأیید مجدد گذرواژه و ثبت دلیل در حسابرسی است.
          </div>
        </div>
        <fieldset className="field">
          <legend className="field-label">دامنه بازیابی</legend>
          <div className="choice-grid">
            {restoreScopes.map((scope) => (
              <label key={scope} className="choice selected">
                <input type="checkbox" checked readOnly />
                <span className="small">
                  <span>{restoreScopeLabels[scope] ?? scope}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <Field
          label="دلیل بازیابی"
          htmlFor="restore-reason"
          required
          error={restoreTouched && !reasonValid ? "دلیل باید حداقل ۳ نویسه باشد." : undefined}
          help="این دلیل در گزارش حسابرسی ثبت می‌شود."
        >
          <textarea
            id="restore-reason"
            className="input textarea"
            rows={3}
            value={restoreReason}
            onBlur={() => setRestoreTouched(true)}
            onChange={(event) => setRestoreReason(event.target.value)}
          />
        </Field>
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null}
        title="حذف نسخه پشتیبان"
        description={`نسخه ${deleteTarget ? formatDateTime(deleteTarget.createdAt) : ""} حذف می‌شود.`}
        confirmLabel="حذف نسخه"
        warnings={["این نسخه دیگر برای بازیابی در دسترس نخواهد بود.", "حذف در گزارش رویدادها ثبت می‌شود."]}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void executeDelete()}
      />
    </>
  );
}
