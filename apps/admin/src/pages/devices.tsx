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
  Tabs,
} from "../components/primitives";
import { deviceStatusLabels, inviteStatusLabels } from "../i18n/fa";
import { formatCountdown, formatDate, formatDateTime, formatNumber, timeAgo } from "../lib/format";
import { useStore } from "../state/store";
import type { Device, InviteMode } from "../state/types";

function qrMatrix(token: string): boolean[][] {
  const size = 21;
  const matrix = Array.from({ length: size }, () => Array.from({ length: size }, () => false));
  let seed = 0;
  for (let index = 0; index < token.length; index += 1) {
    seed = (seed * 31 + token.charCodeAt(index)) >>> 0;
  }
  const finderAt = (startRow: number, startCol: number) => {
    for (let row = 0; row < 7; row += 1) {
      for (let col = 0; col < 7; col += 1) {
        const border = row === 0 || row === 6 || col === 0 || col === 6;
        const core = row >= 2 && row <= 4 && col >= 2 && col <= 4;
        const target = matrix[startRow + row];
        if (target) target[startCol + col] = border || core;
      }
    }
  };
  finderAt(0, 0);
  finderAt(0, size - 7);
  finderAt(size - 7, 0);
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      const inFinder =
        (row < 8 && col < 8) || (row < 8 && col > size - 9) || (row > size - 9 && col < 8);
      if (inFinder) continue;
      seed = (seed * 1103515245 + 12345) >>> 0;
      const target = matrix[row];
      if (target) target[col] = ((seed >>> 16) & 1) === 1;
    }
  }
  return matrix;
}

function QrPreview({ token }: { token: string }) {
  const matrix = useMemo(() => qrMatrix(token), [token]);
  return (
    <svg className="qr-svg" viewBox="0 0 21 21" role="img" aria-label={`نمای دعوت ${token}`}>
      <rect width="21" height="21" fill="#ffffff" />
      {matrix.map((row, rowIndex) =>
        row.map((on, colIndex) =>
          on ? (
            <rect
              key={`${rowIndex}-${colIndex}`}
              x={colIndex}
              y={rowIndex}
              width="1"
              height="1"
              fill="#07110d"
            />
          ) : null,
        ),
      )}
    </svg>
  );
}

export function DevicesPage() {
  const { state, createInvite, cancelInvite, revokeDevice, restoreDevice, toggleDeviceTrust, pushToast } = useStore();
  const [mode, setMode] = useState<InviteMode>("qr");
  const [expiry, setExpiry] = useState("48");
  const [maxUses, setMaxUses] = useState("2");
  const [generated, setGenerated] = useState<{ token: string; expiresAt: string } | null>(null);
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

  const inviteLink = (token: string) => `https://kinova.local/join/${token}`;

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
        <Card title="دعوت عضو جدید" subtitle="یک دعوت‌نامه یک‌بارمصرف یا محدود بسازید">
          <Tabs
            tabs={[
              { id: "qr", label: "QR Code" },
              { id: "code", label: "کد دستی" },
              { id: "link", label: "لینک دعوت" },
            ]}
            active={mode}
            onChange={(value) => setMode(value as InviteMode)}
          />
          <div className="form-grid" style={{ marginTop: 14 }}>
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
            <Button
              variant="primary"
              icon="plus"
              onClick={() => {
                const invite = createInvite({
                  mode,
                  maxUses: Number(maxUses),
                  expiresInHours: Number(expiry),
                });
                setGenerated({ token: invite.token, expiresAt: invite.expiresAt });
                pushToast({
                  tone: "success",
                  title: "دعوت‌نامه ساخته شد",
                  description: "با دستگاه عضو، QR یا کد را اسکن کنید.",
                });
              }}
            >
              ساخت دعوت‌نامه
            </Button>
            <span className="muted tiny">دعوت فعال: {formatNumber(activeInvites.length)}</span>
          </div>

          {generated ? (
            <div style={{ marginTop: 16 }}>
              <hr className="divider" />
              <div className="qr-card">
                {mode === "qr" ? <QrPreview token={generated.token} /> : null}
                <div className="qr-meta">
                  <span className="muted small">کد اتصال دستی</span>
                  <span className="code-chip">{generated.token}</span>
                  <span className="muted small">لینک دعوت</span>
                  <span className="mono small" style={{ direction: "ltr" }}>{inviteLink(generated.token)}</span>
                  <span className="muted tiny">
                    اعتبار: {formatCountdown(generated.expiresAt)} · حداکثر {formatNumber(Number(maxUses))} دستگاه
                  </span>
                  <div className="copy-row" style={{ marginTop: 4 }}>
                    <Button size="sm" icon="copy" onClick={() => void copy(generated.token, "کد دعوت")}>
                      کپی کد
                    </Button>
                    <Button size="sm" variant="ghost" icon="link" onClick={() => void copy(inviteLink(generated.token), "لینک")}>
                      کپی لینک
                    </Button>
                  </div>
                </div>
              </div>
              {mode === "qr" ? (
                <p className="muted tiny" style={{ marginTop: 10 }}>
                  پیش‌نمایش QR برای طراحی است؛ تولید QR قابل اسکن در مرحله اتصال به Backend با کتابخانه استاندارد انجام می‌شود.
                </p>
              ) : null}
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
                        <span className="code-chip" style={{ fontSize: "0.76rem" }}>{invite.token}</span>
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
                              onClick={() => {
                                cancelInvite(invite.id);
                                pushToast({ tone: "info", title: "دعوت لغو شد", description: invite.token });
                              }}
                            >
                              لغو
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
                            {device.trusted ? "دستگاه مورد اعتماد" : "مورد اعتماد نیست"} · {formatNumber(device.sessions)} نشست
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
                          <IconButton label="لغو دسترسی" icon="trash" onClick={() => setRevokeTarget(device)} />
                        ) : (
                          <IconButton
                            label="فعال‌سازی مجدد"
                            icon="refresh"
                            onClick={() => {
                              restoreDevice(device.id);
                              pushToast({ tone: "info", title: "دستگاه فعال شد", description: device.name });
                            }}
                          />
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
        لغو دسترسی دستگاه یک عملیات امنیتی جدی است و همیشه با تأیید انجام می‌شود. در نسخه واقعی، این عملیات باید توکن‌ها و
        نشست‌های فعال دستگاه را در Backend باطل کند، نه فقط رکورد رابط کاربری را.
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
            {detailDevice ? (
              <Button
                icon={detailDevice.trusted ? "lock" : "checkCircle"}
                onClick={() => {
                  toggleDeviceTrust(detailDevice.id);
                  setDetailDevice({ ...detailDevice, trusted: !detailDevice.trusted });
                }}
              >
                {detailDevice.trusted ? "لغو اعتماد" : "اعتماد به دستگاه"}
              </Button>
            ) : null}
            {detailDevice?.status === "active" ? (
              <Button variant="danger" icon="trash" onClick={() => { setRevokeTarget(detailDevice); setDetailDevice(null); }}>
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
              { label: "مورد اعتماد", value: detailDevice.trusted ? "بله" : "خیر" },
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
          if (!revokeTarget) return;
          revokeDevice(revokeTarget.id);
          pushToast({
            tone: "warning",
            title: "دسترسی دستگاه لغو شد",
            description: `دلیل ثبت‌شده: ${reason}`,
          });
          setRevokeTarget(null);
        }}
      />
    </>
  );
}
