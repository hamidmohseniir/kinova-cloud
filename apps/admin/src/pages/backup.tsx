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

const restoreScopes = ["پیام‌ها", "فایل‌ها", "تنظیمات", "کلید مدیریتی", "اعضا و دستگاه‌ها"];

export function BackupPage() {
  const { state, runBackup, verifyBackup, deleteBackup, recordRestore, pushToast } = useStore();
  const [restoreTarget, setRestoreTarget] = useState<Backup | null>(null);
  const [restoreScope, setRestoreScope] = useState<string[]>(restoreScopes);
  const [restoreReason, setRestoreReason] = useState("");
  const [restoreTouched, setRestoreTouched] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Backup | null>(null);

  const setting = (id: string) => state.settings.find((entry) => entry.id === id);
  const scheduleValue = String(setting("backup.schedule")?.value ?? "off");
  const scheduleLabel =
    scheduleValue === "daily" ? "روزانه" : scheduleValue === "weekly" ? "هفتگی" : "خاموش";
  const keepCopies = Number(setting("backup.keepCopies")?.value ?? 5);
  const includeKeys = Boolean(setting("backup.includeKeys")?.value);
  const defaultProvider = state.providers.find((entry) => entry.isDefault);
  const running = state.backups.some((entry) => entry.status === "running");
  const lastSuccess = state.backups.find((entry) => entry.status === "success");

  const providerName = (id: string) => state.providers.find((entry) => entry.id === id)?.name ?? "نامشخص";

  const reasonValid = restoreReason.trim().length >= 3;
  const canSubmitRestore = reasonValid && restoreScope.length > 0;

  return (
    <>
      <PageHeader
        title="پشتیبان‌گیری و بازیابی"
        description="اجرای پشتیبان کامل یا زمان‌بندی‌شده، بررسی صحت، بازیابی انتخابی و برنامه بازیابی کلید."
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
              <span>تنظیمات زمان‌بندی</span>
            </a>
            <Button
              variant="primary"
              icon="backup"
              disabled={running}
              onClick={() => {
                runBackup();
                pushToast({ tone: "info", title: "پشتیبان‌گیری آغاز شد", description: "در نسخه واقعی پیشرفت از منبع مقصد خوانده می‌شود." });
              }}
            >
              اجرای پشتیبان دستی
            </Button>
          </>
        }
      />

      <div className="grid cols-2">
        <Card title="سیاست فعلی" subtitle="بر اساس تنظیمات سیستم">
          <KeyValue
            rows={[
              { label: "زمان‌بندی", value: scheduleLabel },
              { label: "نسخه‌های نگهداری‌شده", value: `${formatNumber(keepCopies)} نسخه` },
              {
                label: "کلید مدیریتی در پشتیبان",
                value: includeKeys ? <Badge tone="warn">شامل می‌شود</Badge> : <Badge tone="bad">شامل نمی‌شود</Badge>,
              },
              { label: "مقصد پیش‌فرض", value: defaultProvider?.name ?? "تعیین نشده" },
              {
                label: "آخرین پشتیبان موفق",
                value: lastSuccess ? formatDateTime(lastSuccess.createdAt) : "ندارد",
              },
            ]}
          />
          <SectionHint>
            سیاست حذف نسخه‌های قدیمی بر اساس تعداد نسخه‌های نگهداری‌شده اعمال می‌شود. حذف نسخه‌ها در نسخه واقعی پس از
            تأیید صریح انجام خواهد شد.
          </SectionHint>
        </Card>

        <Card title="برنامه بازیابی کلید" subtitle="پیش‌نیاز بازیابی داده‌های رمزنگاری‌شده">
          <div className="stack" style={{ gap: 10 }}>
            <KeyValue
              rows={[
                { label: "نسخه کلید عمومی مدیر", value: `v${formatNumber(state.key.version)}` },
                { label: "وضعیت کلید", value: state.key.status === "ready" ? "آماده" : "در حال چرخش" },
                { label: "نسخه‌های پشتیبان کلید", value: `${formatNumber(state.key.backups)} نسخه` },
                { label: "آخرین بررسی کلید", value: formatDateTime(state.key.lastVerified) },
              ]}
            />
            <div className="callout callout-info">
              <Icon name="key" size={16} />
              <div className="small">
                کلید خصوصی مدیر هرگز در Worker یا D1 ذخیره نمی‌شود. بازیابی فقط زمانی ممکن است که نسخه پشتیبان شامل
                کلید باشد و کلید خصوصی از محل امن مدیر در دسترس باشد. پیش از بازیابی، وضعیت کلید را بررسی کنید.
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
                              disabled={backup.checksumOk === true}
                              onClick={() => {
                                verifyBackup(backup.id);
                                pushToast({ tone: "success", title: "صحت نسخه تأیید شد" });
                              }}
                            >
                              بررسی صحت
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              icon="refresh"
                              onClick={() => {
                                setRestoreTarget(backup);
                                setRestoreScope(backup.scope.filter((scope) => restoreScopes.includes(scope)));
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
              disabled={!canSubmitRestore}
              onClick={() => {
                setRestoreTouched(true);
                if (!canSubmitRestore || !restoreTarget) return;
                recordRestore(restoreTarget.id);
                setRestoreTarget(null);
                pushToast({
                  tone: "warning",
                  title: "درخواست بازیابی ثبت شد",
                  description: "در نسخه واقعی ابتدا کلیدها و سپس دامنه‌های انتخابی بازیابی می‌شوند.",
                });
              }}
            >
              ثبت درخواست بازیابی
            </Button>
          </>
        }
      >
        <div className="callout callout-warn" style={{ marginBottom: 12 }}>
          <Icon name="alertTriangle" size={18} />
          <div>
            بازیابی ممکن است داده‌های فعلی را بازنویسی کند. برای داده‌های رمزنگاری‌شده، ابتدا دسترسی به کلید خصوصی مدیر
            بررسی شود؛ در غیر این صورت محتوای E2EE بازیابی نمی‌شود.
          </div>
        </div>
        <fieldset className="field">
          <legend className="field-label">دامنه بازیابی</legend>
          <div className="choice-grid">
            {restoreScopes.map((scope) => {
              const checked = restoreScope.includes(scope);
              return (
                <label key={scope} className={`choice ${checked ? "selected" : ""}`.trim()}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(event) =>
                      setRestoreScope((current) =>
                        event.target.checked ? [...current, scope] : current.filter((entry) => entry !== scope),
                      )
                    }
                  />
                  <span className="small">
                    <span>{scope}</span>
                  </span>
                </label>
              );
            })}
          </div>
          {restoreScope.length === 0 ? <p className="field-error">حداقل یک دامنه انتخاب کنید.</p> : null}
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
        onConfirm={() => {
          if (deleteTarget) {
            deleteBackup(deleteTarget.id);
            pushToast({ tone: "warning", title: "نسخه پشتیبان حذف شد" });
          }
          setDeleteTarget(null);
        }}
      />
    </>
  );
}
