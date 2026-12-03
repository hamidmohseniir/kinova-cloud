import { useMemo, useState } from "react";
import { Icon } from "../components/Icon";
import {
  Avatar,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  IconButton,
  KeyValue,
  PageHeader,
  SearchInput,
  SectionHint,
  Select,
  SortHeader,
} from "../components/primitives";
import { memberStatusLabels, roleLabels } from "../i18n/fa";
import { formatDate, formatDateTime, formatNumber, timeAgo } from "../lib/format";
import { routeHref } from "../lib/router";
import { useStore } from "../state/store";
import type { Member, MemberRole, MemberStatus } from "../state/types";

const roleTone: Record<MemberRole, "accent" | "info" | "muted" | "warn"> = {
  owner: "accent",
  admin: "info",
  member: "muted",
  restricted: "warn",
};

const statusTone: Record<MemberStatus, "ok" | "info" | "bad"> = {
  active: "ok",
  invited: "info",
  suspended: "bad",
};

export function MembersPage() {
  const { state } = useStore();
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("all");
  const [status, setStatus] = useState("all");
  const [sort, setSort] = useState<{ key: "name" | "joined" | "activity"; direction: "asc" | "desc" }>({
    key: "activity",
    direction: "desc",
  });

  const rows = useMemo(() => {
    const term = search.trim();
    const filtered = state.members.filter((member) => {
      if (term && !member.name.includes(term)) return false;
      if (role !== "all" && member.role !== role) return false;
      if (status !== "all" && member.status !== status) return false;
      return true;
    });
    return [...filtered].sort((a, b) => {
      const factor = sort.direction === "asc" ? 1 : -1;
      if (sort.key === "name") return a.name.localeCompare(b.name, "fa") * factor;
      const aTime = new Date(sort.key === "joined" ? a.joinedAt : a.lastActive).getTime();
      const bTime = new Date(sort.key === "joined" ? b.joinedAt : b.lastActive).getTime();
      return (aTime - bTime) * factor;
    });
  }, [state.members, search, role, status, sort]);

  const toggleSort = (key: "name" | "joined" | "activity") => {
    setSort((current) =>
      current.key === key
        ? { key, direction: current.direction === "asc" ? "desc" : "asc" }
        : { key, direction: key === "name" ? "asc" : "desc" },
    );
  };

  const deviceCount = (memberId: string) =>
    state.devices.filter((device) => device.memberId === memberId && device.status === "active").length;

  return (
    <>
      <PageHeader
        title="اعضای خانواده"
        description="مدیریت عضویت، نقش‌ها و وضعیت دسترسی اعضای خانواده. هویت مدیریتی شما از نقش خانوادگی جدا نگه داشته می‌شود."
        meta={
          <>
            <Badge tone="ok" dot>
              {formatNumber(state.members.filter((member) => member.status === "active").length)} عضو فعال
            </Badge>
            <Badge tone="info">{formatNumber(state.members.filter((member) => member.status === "invited").length)} دعوت در انتظار</Badge>
            {state.members.some((member) => member.status === "suspended") ? (
              <Badge tone="bad">
                {formatNumber(state.members.filter((member) => member.status === "suspended").length)} غیرفعال
              </Badge>
            ) : null}
          </>
        }
        actions={
          <a className="btn btn-primary btn-md" href={routeHref("/devices")}>
            <Icon name="qr" size={16} />
            <span>دعوت عضو جدید</span>
          </a>
        }
      />

      <Card>
        <div className="filter-bar">
          <SearchInput value={search} onChange={setSearch} placeholder="جستجوی نام عضو…" ariaLabel="جستجوی اعضا" />
          <Select
            value={role}
            onChange={setRole}
            ariaLabel="فیلتر نقش"
            options={[
              { value: "all", label: "همه نقش‌ها" },
              { value: "owner", label: "مالک" },
              { value: "admin", label: "مدیر" },
              { value: "member", label: "عضو" },
              { value: "restricted", label: "محدود" },
            ]}
          />
          <Select
            value={status}
            onChange={setStatus}
            ariaLabel="فیلتر وضعیت"
            options={[
              { value: "all", label: "همه وضعیت‌ها" },
              { value: "active", label: "فعال" },
              { value: "invited", label: "دعوت‌شده" },
              { value: "suspended", label: "غیرفعال" },
            ]}
          />
          <span className="toolbar-spacer" />
          <span className="muted small">{formatNumber(rows.length)} نتیجه</span>
        </div>

        {rows.length === 0 ? (
          <EmptyState
            icon="users"
            title="عضوی یافت نشد"
            description="شرط جستجو یا فیلترها را تغییر دهید."
            action={
              <Button
                variant="ghost"
                onClick={() => {
                  setSearch("");
                  setRole("all");
                  setStatus("all");
                }}
              >
                پاک کردن فیلترها
              </Button>
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <SortHeader label="عضو" active={sort.key === "name"} direction={sort.direction} onClick={() => toggleSort("name")} />
                  <th scope="col">نقش</th>
                  <th scope="col">وضعیت</th>
                  <SortHeader label="تاریخ عضویت" active={sort.key === "joined"} direction={sort.direction} onClick={() => toggleSort("joined")} />
                  <SortHeader label="آخرین فعالیت" active={sort.key === "activity"} direction={sort.direction} onClick={() => toggleSort("activity")} />
                  <th scope="col">دستگاه‌ها</th>
                  <th scope="col" aria-label="عملیات" />
                </tr>
              </thead>
              <tbody>
                {rows.map((member) => (
                  <tr key={member.id}>
                    <td>
                      <div className="member-cell">
                        <Avatar name={member.name} hue={member.hue} online={member.online} />
                        <div className="member-cell-text">
                          <strong>{member.name}</strong>
                          <small>{member.id === state.admin.memberId ? "هویت مدیریتی متصل" : member.note ?? "عضو خانواده"}</small>
                        </div>
                      </div>
                    </td>
                    <td>
                      <Badge tone={roleTone[member.role]}>{roleLabels[member.role]}</Badge>
                    </td>
                    <td>
                      <Badge tone={statusTone[member.status]} dot>
                        {memberStatusLabels[member.status]}
                      </Badge>
                    </td>
                    <td className="cell-muted">{formatDate(member.joinedAt)}</td>
                    <td>
                      <span className="cell-muted">
                        {member.online ? "آنلاین" : timeAgo(member.lastActive)}
                      </span>
                    </td>
                    <td className="cell-muted">{formatNumber(deviceCount(member.id))}</td>
                    <td>
                      <div className="row-actions">
                        <a className="btn btn-secondary btn-sm" href={routeHref(`/members/${member.id}`)}>
                          <Icon name="eye" size={14} />
                          <span>مشاهده</span>
                        </a>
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
        غیرفعال‌سازی عضویت، دسترسی ورود عضو را می‌بندد اما دستگاه‌های ثبت‌شده را حذف نمی‌کند؛ مدیریت جداگانه دستگاه‌ها از
        صفحه «دستگاه‌ها و اتصال‌ها» انجام می‌شود.
      </SectionHint>
    </>
  );
}

export function MemberDetailPage({ id }: { id: string }) {
  const { state, setMemberStatus, revokeDevice, pushToast } = useStore();
  const member = state.members.find((entry) => entry.id === id);
  const [action, setAction] = useState<"suspend" | "activate" | null>(null);
  const [deviceToRevoke, setDeviceToRevoke] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!member) {
    return (
      <Card>
        <EmptyState
          icon="users"
          title="عضو پیدا نشد"
          description="این عضو حذف شده یا شناسه نامعتبر است."
          action={
            <a className="btn btn-secondary btn-md" href={routeHref("/members")}>
              بازگشت به فهرست اعضا
            </a>
          }
        />
      </Card>
    );
  }

  const devices = state.devices.filter((device) => device.memberId === member.id);
  const activeDevices = devices.filter((device) => device.status === "active");
  const conversations = state.conversations.filter((conversation) => conversation.memberIds.includes(member.id));
  const memberEvents = state.events
    .filter((event) => event.actor === member.name || event.target.includes(member.name))
    .slice(0, 5);

  return (
    <>
      <PageHeader
        title={
          <span className="detail-header">
            <Avatar name={member.name} hue={member.hue} size={52} online={member.online} />
            <span className="detail-header-text">
              <span>{member.name}</span>
              <span className="row">
                <Badge tone={roleTone[member.role]}>{roleLabels[member.role]}</Badge>
                <Badge tone={statusTone[member.status]} dot>
                  {memberStatusLabels[member.status]}
                </Badge>
                {member.online ? <Badge tone="ok">آنلاین</Badge> : null}
              </span>
            </span>
          </span>
        }
        description={member.note}
        actions={
          <>
            <a className="btn btn-ghost btn-md" href={routeHref("/members")}>
              بازگشت
            </a>
            {member.status === "suspended" ? (
              <Button variant="primary" icon="checkCircle" onClick={() => setAction("activate")}>
                فعال‌سازی عضویت
              </Button>
            ) : (
              <Button variant="danger" icon="lock" onClick={() => setAction("suspend")}>
                غیرفعال‌سازی عضویت
              </Button>
            )}
          </>
        }
      />

      {member.status === "suspended" ? (
        <div className="callout callout-danger">
          <Icon name="alertTriangle" size={18} />
          <div>عضویت این کاربر غیرفعال است. ورود و دریافت پیام تا زمان فعال‌سازی مجدد ممکن نیست.</div>
        </div>
      ) : null}

      <div className="detail-grid">
        <div className="mini-stat">
          <span>دستگاه‌های فعال</span>
          <strong>{formatNumber(activeDevices.length)}</strong>
        </div>
        <div className="mini-stat">
          <span>مکالمات مشترک</span>
          <strong>{formatNumber(conversations.length)}</strong>
        </div>
        <div className="mini-stat">
          <span>تاریخ عضویت</span>
          <strong className="small">{formatDate(member.joinedAt)}</strong>
        </div>
        <div className="mini-stat">
          <span>آخرین فعالیت</span>
          <strong className="small">{member.online ? "همین حالا" : timeAgo(member.lastActive)}</strong>
        </div>
      </div>

      <div className="split">
        <div className="stack">
          <Card title="اطلاعات پروفایل" subtitle="هویت خانوادگی و نقش دسترسی">
            <KeyValue
              rows={[
                { label: "نام کامل", value: member.name },
                { label: "نقش خانوادگی", value: roleLabels[member.role] },
                { label: "وضعیت عضویت", value: memberStatusLabels[member.status] },
                { label: "تاریخ عضویت", value: formatDateTime(member.joinedAt) },
                { label: "آخرین فعالیت", value: formatDateTime(member.lastActive) },
                { label: "توضیحات", value: member.note ?? "—" },
              ]}
            />
            {member.id === state.admin.memberId ? (
              <div className="section-hint" style={{ marginTop: 12 }}>
                <Icon name="info" size={16} />
                <div>
                  شما هم‌زمان مدیر سامانه و عضو عادی خانواده هستید. هویت مدیریتی («{state.admin.role}») از نقش خانوادگی
                  («{roleLabels[member.role]}») جدا نگه داشته می‌شود و در گزارش‌های حسابرسی قابل تفکیک است.
                </div>
              </div>
            ) : null}
          </Card>

          <Card
            title="دستگاه‌های متصل"
            subtitle={`${formatNumber(activeDevices.length)} دستگاه فعال از ${formatNumber(devices.length)} ثبت‌شده`}
            actions={<a className="link-inline" href={routeHref("/devices")}>مدیریت دستگاه‌ها</a>}
          >
            {devices.length === 0 ? (
              <EmptyState icon="devices" title="دستگاهی ثبت نشده" description="این عضو هنوز دستگاهی متصل نکرده است." />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th scope="col">دستگاه</th>
                      <th scope="col">آخرین فعالیت</th>
                      <th scope="col">وضعیت</th>
                      <th scope="col" aria-label="عملیات" />
                    </tr>
                  </thead>
                  <tbody>
                    {devices.map((device) => (
                      <tr key={device.id}>
                        <td>
                          <strong className="cell-strong">{device.name}</strong>
                          <p className="cell-muted">{device.os}</p>
                        </td>
                        <td className="cell-muted">{timeAgo(device.lastActive)}</td>
                        <td>
                          <Badge tone={device.status === "active" ? "ok" : "bad"} dot>
                            {device.status === "active" ? "فعال" : "لغو دسترسی"}
                          </Badge>
                        </td>
                        <td>
                          <div className="row-actions">
                            {device.status === "active" ? (
                              <IconButton
                                label={`لغو دسترسی ${device.name}`}
                                icon="trash"
                                onClick={() => setDeviceToRevoke(device.id)}
                              />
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

          <Card title="تاریخچه ورود و فعالیت" subtitle="آخرین رخدادهای مرتبط با این عضو">
            {memberEvents.length === 0 ? (
              <EmptyState icon="clock" title="رخدادی ثبت نشده" description="فعالیتی برای این عضو در گزارش‌ها نیست." />
            ) : (
              <ul className="timeline">
                {memberEvents.map((event) => (
                  <li key={event.id} className={event.result === "success" ? "timeline-ok" : "timeline-bad"}>
                    <p className="timeline-title">{event.detail}</p>
                    <p className="timeline-meta">
                      {formatDateTime(event.at)} · نتیجه: {event.result === "success" ? "موفق" : event.result === "denied" ? "رد دسترسی" : "ناموفق"}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="stack">
          <Card title="مکالمات مرتبط" subtitle="گفتگوهای مشترک این عضو">
            {conversations.length === 0 ? (
              <EmptyState icon="chat" title="مکالمه‌ای نیست" />
            ) : (
              <ul className="activity-list">
                {conversations.map((conversation) => (
                  <li key={conversation.id}>
                    <span className="activity-icon">
                      <Icon name={conversation.kind === "group" ? "users" : "chat"} size={16} />
                    </span>
                    <div className="activity-body">
                      <p>
                        <a href={routeHref(`/conversations/${conversation.id}`)}>{conversation.title}</a>
                      </p>
                      <p className="muted">
                        {formatNumber(conversation.messageCount)} پیام · {timeAgo(conversation.lastAt)}
                      </p>
                    </div>
                    <Badge tone={conversation.encryption === "e2ee" ? "accent" : "info"}>
                      {conversation.encryption === "e2ee" ? "E2EE" : "مدیریت‌شده"}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="وضعیت دسترسی" subtitle="بر اساس رکورد عضویت در Backend">
            <KeyValue
              rows={[
                {
                  label: "ورود به سامانه",
                  value: member.status === "suspended" ? "مسدود" : member.status === "invited" ? "در انتظار پذیرش دعوت" : "مجاز",
                },
                { label: "نقش خانوادگی", value: roleLabels[member.role] },
                { label: "دستگاه‌های فعال", value: formatNumber(activeDevices.length) },
                {
                  label: "آخرین فعالیت ثبت‌شده",
                  value: member.online ? "همین حالا" : timeAgo(member.lastActive),
                },
              ]}
            />
            <SectionHint>
              مجوزهای دقیق هر نقش و کنترل ارسال فایل در API فعلی به‌صورت فهرست جداگانه گزارش نمی‌شوند؛ سرور همچنان
              مرجع نهایی دسترسی است.
            </SectionHint>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={action !== null}
        title={action === "suspend" ? "غیرفعال‌سازی عضویت" : "فعال‌سازی دوباره عضویت"}
        description={
          action === "suspend"
            ? `عضویت «${member.name}» غیرفعال می‌شود. پیام‌های قبلی حذف نمی‌شوند و دستگاه‌ها تا لغو دسترسی، ثبت‌شده می‌مانند.`
            : `عضویت «${member.name}» دوباره فعال می‌شود و امکان ورود خواهد داشت.`
        }
        confirmLabel={action === "suspend" ? "غیرفعال کن" : "فعال کن"}
        tone={action === "suspend" ? "danger" : "primary"}
        warnings={action === "suspend" ? ["ورود عضو تا فعال‌سازی مجدد مسدود می‌شود.", "لغو دستگاه‌ها جداگانه انجام می‌شود."] : []}
        onClose={() => setAction(null)}
        onConfirm={() => {
          if (!action || busy) return;
          const next = action;
          const target = member;
          setBusy(true);
          void setMemberStatus(target.id, next === "suspend" ? "suspended" : "active").then((result) => {
            setBusy(false);
            if (!result.ok) {
              pushToast({ tone: "error", title: "تغییر وضعیت عضویت ناموفق", description: result.message });
              return;
            }
            pushToast({
              tone: next === "suspend" ? "warning" : "success",
              title: next === "suspend" ? "عضویت غیرفعال شد" : "عضویت فعال شد",
              description: target.name,
            });
            setAction(null);
          });
        }}
      />

      <ConfirmDialog
        open={deviceToRevoke !== null}
        title="لغو دسترسی دستگاه"
        description="این عملیات امنیتی است؛ نشست‌ها و توکن‌های دستگاه فوراً باطل می‌شوند. برای دسترسی مجدد، عضو باید با دعوت‌نامه جدید دستگاه را ثبت کند."
        confirmLabel="لغو دسترسی دستگاه"
        warnings={[
          "پیام‌ها و فایل‌های ذخیره‌شده حذف نمی‌شوند.",
          "دستگاه در فهرست با وضعیت «لغو دسترسی» باقی می‌ماند.",
          "این عملیات با دلیل در گزارش حسابرسی ثبت می‌شود.",
        ]}
        requireReason
        reasonLabel="دلیل لغو دسترسی"
        onClose={() => setDeviceToRevoke(null)}
        onConfirm={(reason) => {
          if (!deviceToRevoke || busy) return;
          const target = deviceToRevoke;
          setBusy(true);
          void revokeDevice(target, reason).then((result) => {
            setBusy(false);
            if (!result.ok) {
              pushToast({ tone: "error", title: "لغو دسترسی ناموفق", description: result.message });
              return;
            }
            pushToast({ tone: "warning", title: "دسترسی دستگاه لغو شد", description: `دلیل ثبت‌شده: ${reason}` });
            setDeviceToRevoke(null);
          });
        }}
      />
    </>
  );
}
