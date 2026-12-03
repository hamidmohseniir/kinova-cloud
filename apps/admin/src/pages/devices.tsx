import { useMemo, useState } from "react";
import { Icon } from "../components/Icon";
import {
  Avatar,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Field,
  IconButton,
  KeyValue,
  Modal,
  PageHeader,
  SearchInput,
  SectionHint,
  Select,
} from "../components/primitives";
import { deviceStatusLabels, inviteStatusLabels } from "../i18n/fa";
import { formatCountdown, formatDate, formatDateTime, formatNumber, timeAgo } from "../lib/format";
import { useStore } from "../state/store";
import type { Device } from "../state/types";

export function DevicesPage() {
  const { state, createInvite, cancelInvite, revokeDevice, pushToast } = useStore();
  const [expiry, setExpiry] = useState("48");
  const [maxUses, setMaxUses] = useState("2");
  const [generated, setGenerated] = useState<{ token: string; code?: string; expiresAt: string } | null>(null);
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [memberFilter, setMemberFilter] = useState("all");
  const [detailDevice, setDetailDevice] = useState<Device | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<Device | null>(null);

  const memberName = (memberId: string) =>
    state.members.find((member) => member.id === memberId)?.name ?? "ناشناس";

  const filteredDevices = useMemo(() => {
    const term = search.trim();
    return state.devices.filter((device) => {
      if (term && !device.name.includes(term) && !memberName(device.memberId).includes(term)) return false;
      if (statusFilter !== "all" && device.status !== statusFilter) return false;
      if (memberFilter !== "all" && device.memberId !== memberFilter) return false;
      return true;
    });
  }, [state.devices, search, statusFilter, memberFilter]);

  const activeInvites = state.invites.filter((invite) => invite.status === "active");

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      pushToast({ tone: "success", title: `${label} کپی شد`, description: text });
    } catch {
      pushToast({ tone: "error", title: "کپی ناموفق", description: "دسترسی کلیپ‌بورد در دسترس نیست." });
    }
  };

  const create = async () => {
    if (creating) return;
    setCreating(true);
    const result = await createInvite({ mode: "code", maxUses: Number(maxUses), expiresInHours: Number(expiry) });
    setCreating(false);
    if (!result.ok) {
      pushToast({ tone: "error", title: "ساخت دعوت‌نامه ناموفق", description: result.message });
      return;
    }
    if (!result.invite) {
      pushToast({ tone: "error", title: "ساخت دعوت‌نامه ناموفق", description: "پاسخ سرور دعوت‌نامه‌ای برنگرداند." });
      return;
    }
    setGenerated({ token: result.invite.token, code: result.invite.code, expiresAt: result.invite.expiresAt });
    pushToast({
      tone: "success",
      title: "دعوت‌نامه ساخته شد",
      description: "این دعوت کوتاه‌عمر است؛ آن را فقط با دستگاه عضو موردنظر به اشتراک بگذارید.",
    });
  };

  const cancel = async (id: string, label: string) => {
    if (busyId) return;
    setBusyId(id);
    const result = await cancelInvite(id);
    setBusyId(null);
    if (result.ok) pushToast({ tone: "warning", title: "دعوت لغو شد", description: label });
    else pushToast({ tone: "error", title: "لغو دعوت ناموفق", description: result.message });
  };

  const revoke = async (reason: string) => {
    if (!revokeTarget || busyId) return;
    const target = revokeTarget;
    setBusyId(target.id);
    const result = await revokeDevice(target.id, reason);
    setBusyId(null);
    if (result.ok) {
      setRevokeTarget(null);
      pushToast({ tone: "warning", title: "دسترسی دستگاه لغو شد", description: `دلیل ثبت‌شده: ${reason}` });
    } else {
      pushToast({ tone: "error", title: "لغو دسترسی ناموفق", description: result.message });
    }
  };

  return (
    <>
      <PageHeader
        title="دستگاه‌ها و اتصال‌ها"
        description="ثبت دستگاه جدید با دعوت‌نامه امن، مدیریت دستگاه‌های ثبت‌شده و لغو دسترسی دستگاه‌های مشکوک."
        meta={
          <>
            <Badge tone="ok" dot>
              {formatNumber(state.devices.filter((device) => device.status === "active").length)} دستگاه فعال
            </Badge>
            <Badge tone="info">{formatNumber(activeInvites.length)} دعوت فعال</Badge>
          </>
        }
      />

      <div className="grid cols-2">
        <Card title="دعوت عضو جدید" subtitle="دعوت کوتاه‌عمر می‌سازد؛ متن دعوت فقط یک بار نمایش داده می‌شود">
          <div className="form-grid" style={{ marginTop: 0 }}>
            <Field label="اعتبار دعوت" htmlFor="invite-expiry" help="پس از این مدت، دعوت منقضی می‌شود.">
              <Select
                value={expiry}
                onChange={setExpiry}
                ariaLabel="اعتبار دعوت"
                options={[
                  { value: "12", label: "۱۲ ساعت" },
                  { value: "24", label: "۲۴ ساعت" },
                  { value: "48", label: "۴۸ ساعت" },
                  { value: "72", label: "۷۲ ساعت" },
                ]}
              />
            </Field>
            <Field label="حداکثر استفاده" htmlFor="invite-uses" help="هر استفاده به یک دستگاه جدید اختصاص دارد.">
              <Select
                value={maxUses}
                onChange={setMaxUses}
                ariaLabel="حداکثر استفاده"
                options={[
                  { value: "1", label: "یک دستگاه" },
                  { value: "2", label: "۲ دستگاه" },
                  { value: "3", label: "۳ دستگاه" },
                  { value: "5", label: "۵ دستگاه" },
                ]}
              />
            </Field>
          </div>
          <div className="row" style={{ marginTop: 14 }}>
            <Button variant="primary" icon="plus" disabled={creating} onClick={() => void create()}>
              {creating ? "در حال ساخت…" : "ساخت دعوت‌نامه"}
            </Button>
            <span className="muted tiny">دعوت فعال: {formatNumber(activeInvites.length)}</span>
          </div>

          {generated ? (
            <div style={{ marginTop: 16 }}>
              <hr className="divider" />
              <div className="qr-card">
                <div className="qr-meta">
                  {generated.code ? (
                    <>
                      <span className="muted small">کد کوتاه دعوت</span>
                      <span className="code-chip">{generated.code}</span>
                    </>
                  ) : null}
                  <span className="muted small">متن دعوت (یک‌بارمصرف)</span>
                  <span className="mono small" style={{ direction: "ltr", wordBreak: "break-all" }}>{generated.token}</span>
                  <span className="muted tiny">
                    اعتبار: {formatCountdown(generated.expiresAt)} · حداکثر {formatNumber(Number(maxUses))} دستگاه
                  </span>
                  <div className="copy-row" style={{ marginTop: 4 }}>
                    <Button size="sm" icon="copy" onClick={() => void copy(generated.token, "متن دعوت")}>
                      کپی متن دعوت
                    </Button>
                    {generated.code ? (
                      <Button size="sm" variant="ghost" icon="key" onClick={() => void copy(generated.code ?? "", "کد دعوت")}>
                        کپی کد
                      </Button>
                    ) : null}
                  </div>
                </div>
              </div>
              <p className="muted tiny" style={{ marginTop: 10 }}>
                این متن را فقط با دستگاه عضو موردنظر به اشتراک بگذارید. ساخت QR و لینک اتصال، بخشی از اپلیکیشن اندروید
                در مرحله بعد است و در این پنل QR قابل اسکن تولید نمی‌شود.
              </p>
            </div>
          ) : null}
        </Card>

        <Card title="دعوت‌نامه‌های اخیر" subtitle="وضعیت، اعتبار و سقف استفاده">
          {state.invites.length === 0 ? (
            <EmptyState icon="qr" title="دعوتی وجود ندارد" description="اولین دعوت را از فرم کنار بسازید." />
          ) : (
            <div className="table-wrap">
              <table className="table" style={{ minWidth: 520 }}>
                <thead>
                  <tr>
                    <th scope="col">دعوت</th>
                    <th scope="col">استفاده</th>
                    <th scope="col">اعتبار</th>
                    <th scope="col">وضعیت</th>
                    <th scope="col" aria-label="عملیات" />
                  </tr>
                </thead>
                <tbody>
                  {state.invites.map((invite) => (
                    <tr key={invite.id}>
                      <td>
                        {invite.code ? (
                          <span className="code-chip" style={{ fontSize: "0.76rem" }}>{invite.code}</span>
                        ) : (
                          <span className="muted tiny">فقط هنگام ساخت نمایش داده شد</span>
                        )}
                        <p className="cell-muted">
                          {invite.mode === "qr" ? "QR" : invite.mode === "code" ? "کد دستی" : "لینک"} ·{" "}
                          {timeAgo(invite.createdAt)}
                        </p>
                      </td>
                      <td className="cell-muted">
                        {formatNumber(invite.uses)} از {formatNumber(invite.maxUses)}
                      </td>
                      <td className="cell-muted">
                        {invite.status === "active" ? formatCountdown(invite.expiresAt) : formatDate(invite.expiresAt)}
                      </td>
                      <td>
                        <Badge
                          tone={
                            invite.status === "active"
                              ? "ok"
                              : invite.status === "expired"
                                ? "warn"
                                : invite.status === "cancelled"
                                  ? "muted"
                                  : "info"
                          }
                          dot
                        >
                          {inviteStatusLabels[invite.status]}
                        </Badge>
                      </td>
                      <td>
                        <div className="row-actions">
                          {invite.status === "active" ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busyId !== null}
                              onClick={() => void cancel(invite.id, invite.code ?? invite.id)}
                            >
                              {busyId === invite.id ? "در حال لغو…" : "لغو"}
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <Card title="دستگاه‌های ثبت‌شده" subtitle="همه دستگاه‌های متصل به حساب اعضای خانواده">
        <div className="filter-bar" style={{ paddingInline: 0 }}>
          <SearchInput value={search} onChange={setSearch} placeholder="جستجوی دستگاه یا عضو…" ariaLabel="جستجوی دستگاه" />
          <Select
            value={statusFilter}
            onChange={setStatusFilter}
            ariaLabel="فیلتر وضعیت دستگاه"
            options={[
              { value: "all", label: "همه وضعیت‌ها" },
              { value: "active", label: "فعال" },
              { value: "revoked", label: "لغو دسترسی" },
            ]}
          />
          <Select
            value={memberFilter}
            onChange={setMemberFilter}
            ariaLabel="فیلتر عضو"
            options={[{ value: "all", label: "همه اعضا" }, ...state.members.map((member) => ({ value: member.id, label: member.name }))]}
          />
          <span className="toolbar-spacer" />
          <span className="muted small">{formatNumber(filteredDevices.length)} دستگاه</span>
        </div>

        {filteredDevices.length === 0 ? (
          <EmptyState icon="devices" title="دستگاهی یافت نشد" description="فیلترها را تغییر دهید." />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">دستگاه</th>
                  <th scope="col">عضو</th>
                  <th scope="col">سیستم‌عامل</th>
                  <th scope="col">ثبت</th>
                  <th scope="col">آخرین فعالیت</th>
                  <th scope="col">وضعیت</th>
                  <th scope="col" aria-label="عملیات" />
                </tr>
              </thead>
              <tbody>
                {filteredDevices.map((device) => (
                  <tr key={device.id}>
                    <td>
                      <div className="member-cell">
                        <span className="file-icon">
                          <Icon
                            name={device.os.startsWith("iOS") || device.os.startsWith("Android") ? "phone" : device.os.startsWith("iPad") ? "tablet" : "laptop"}
                            size={16}
                          />
                        </span>
                        <div className="member-cell-text">
                          <strong>{device.name}</strong>
                          <small>
                            {device.model} · {formatNumber(device.sessions)} نشست
                          </small>
                        </div>
                      </div>
                    </td>
                    <td>
                      <div className="member-cell">
                        <Avatar
                          name={memberName(device.memberId)}
                          hue={state.members.find((member) => member.id === device.memberId)?.hue ?? 160}
                          size={28}
                        />
                        <span className="small">{memberName(device.memberId)}</span>
                      </div>
                    </td>
                    <td className="cell-muted">{device.os}</td>
                    <td className="cell-muted">{formatDate(device.registeredAt)}</td>
                    <td className="cell-muted">{timeAgo(device.lastActive)}</td>
                    <td>
                      <Badge tone={device.status === "active" ? "ok" : "bad"} dot>
                        {deviceStatusLabels[device.status]}
                      </Badge>
                    </td>
                    <td>
                      <div className="row-actions">
                        <IconButton label="جزئیات دستگاه" icon="eye" onClick={() => setDetailDevice(device)} />
                        {device.status === "active" ? (
                          <IconButton label="لغو دسترسی" icon="trash" disabled={busyId !== null} onClick={() => setRevokeTarget(device)} />
                        ) : (
                          <span className="muted tiny">برای اتصال مجدد، دعوت جدید لازم است</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <SectionHint>
        لغو دسترسی دستگاه در Backend انجام می‌شود و نشست‌های فعال آن را باطل می‌کند؛ عملیات با دلیل ثبت و در گزارش
        حسابرسی نگه‌داری می‌شود. دستگاه لغوشده از این پنل فعال نمی‌شود و برای اتصال مجدد به دعوت‌نامه جدید نیاز دارد.
        فعال‌سازی مجدد و «اعتماد به دستگاه» در API فعلی وجود ندارد.
      </SectionHint>

      <Modal
        open={detailDevice !== null}
        title={detailDevice?.name ?? "جزئیات دستگاه"}
        description={detailDevice ? `متعلق به ${memberName(detailDevice.memberId)}` : undefined}
        onClose={() => setDetailDevice(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDetailDevice(null)}>
              بستن
            </Button>
            {detailDevice?.status === "active" ? (
              <Button
                variant="danger"
                icon="trash"
                disabled={busyId !== null}
                onClick={() => { setRevokeTarget(detailDevice); setDetailDevice(null); }}
              >
                لغو دسترسی
              </Button>
            ) : null}
          </>
        }
      >
        {detailDevice ? (
          <KeyValue
            rows={[
              { label: "شناسه دستگاه", value: <span className="mono">{detailDevice.id}</span> },
              { label: "مدل", value: detailDevice.model },
              { label: "سیستم‌عامل", value: detailDevice.os },
              { label: "تاریخ ثبت", value: formatDateTime(detailDevice.registeredAt) },
              { label: "آخرین فعالیت", value: formatDateTime(detailDevice.lastActive) },
              { label: "نشست‌های فعال", value: formatNumber(detailDevice.sessions) },
              { label: "وضعیت", value: deviceStatusLabels[detailDevice.status] },
            ]}
          />
        ) : null}
      </Modal>

      <ConfirmDialog
        open={revokeTarget !== null}
        title="لغو دسترسی دستگاه"
        description={
          revokeTarget
            ? `دستگاه «${revokeTarget.name}» متعلق به ${memberName(revokeTarget.memberId)} از حساب خارج می‌شود.`
            : undefined
        }
        confirmLabel="لغو دسترسی"
        warnings={[
          "همه نشست‌ها و توکن‌های این دستگاه فوراً باطل می‌شوند.",
          "برای اتصال مجدد، دعوت‌نامه جدید لازم است.",
          "پیام‌ها و فایل‌های قبلی حذف نمی‌شوند.",
        ]}
        requireReason
        reasonLabel="دلیل لغو دسترسی"
        onClose={() => setRevokeTarget(null)}
        onConfirm={(reason) => {
          void revoke(reason);
        }}
      />
    </>
  );
}
