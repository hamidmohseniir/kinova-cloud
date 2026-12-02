import { useMemo, useState } from "react";
import { Icon } from "../components/Icon";
import {
  Avatar,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  KeyValue,
  PageHeader,
  SearchInput,
  Select,
  SortHeader,
} from "../components/primitives";
import { encryptionLabels, fileKindLabels } from "../i18n/fa";
import { formatBytes, formatDateTime, formatNumber, timeAgo } from "../lib/format";
import { routeHref } from "../lib/router";
import { useStore } from "../state/store";
import type { ItemEncryption, Message, MessageKind } from "../state/types";

const kindLabels: Record<MessageKind, string> = {
  text: " متن",
  image: "تصویر",
  file: "فایل",
  voice: "صدا",
  system: "سیستمی",
};

function EncryptionBadge({ encryption }: { encryption: ItemEncryption }) {
  return (
    <Badge tone={encryption === "e2ee" ? "accent" : "info"}>
      {encryption === "e2ee" ? "E2EE" : "مدیریت‌شده"}
    </Badge>
  );
}

export function ConversationsPage() {
  const { state } = useStore();
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState("all");
  const [sort, setSort] = useState<{ key: "activity" | "messages" | "title"; direction: "asc" | "desc" }>({
    key: "activity",
    direction: "desc",
  });

  const memberName = (memberId: string) =>
    state.members.find((member) => member.id === memberId)?.name ?? "ناشناس";

  const rows = useMemo(() => {
    const term = search.trim();
    const filtered = state.conversations.filter((conversation) => {
      const memberNames = conversation.memberIds.map(memberName).join(" ");
      if (term && !conversation.title.includes(term) && !memberNames.includes(term)) return false;
      if (kind !== "all" && conversation.kind !== kind) return false;
      return true;
    });
    return [...filtered].sort((a, b) => {
      const factor = sort.direction === "asc" ? 1 : -1;
      if (sort.key === "title") return a.title.localeCompare(b.title, "fa") * factor;
      if (sort.key === "messages") return (a.messageCount - b.messageCount) * factor;
      return (new Date(a.lastAt).getTime() - new Date(b.lastAt).getTime()) * factor;
    });
  }, [state.conversations, search, kind, sort]);

  const toggleSort = (key: "activity" | "messages" | "title") => {
    setSort((current) =>
      current.key === key
        ? { key, direction: current.direction === "asc" ? "desc" : "asc" }
        : { key, direction: key === "title" ? "asc" : "desc" },
    );
  };

  return (
    <>
      <PageHeader
        title="مکالمات و پیام‌ها"
        description="رصد مکالمات خانواده، بررسی وضعیت رمزنگاری و دسترسی مدیریتی کنترل‌شده به محتوا."
        meta={
          <>
            <Badge tone="info">{formatNumber(state.conversations.length)} مکالمه</Badge>
            <Badge tone="accent">
              {formatNumber(state.conversations.filter((conversation) => conversation.encryption === "e2ee").length)} مکالمه E2EE
            </Badge>
          </>
        }
        actions={
          <a className="btn btn-secondary btn-md" href={routeHref("/settings")}>
            <Icon name="lock" size={16} />
            <span>تنظیمات رمزنگاری</span>
          </a>
        }
      />

      <Card>
        <div className="filter-bar">
          <SearchInput value={search} onChange={setSearch} placeholder="جستجوی مکالمه یا عضو…" ariaLabel="جستجوی مکالمه" />
          <Select
            value={kind}
            onChange={setKind}
            ariaLabel="فیلتر نوع مکالمه"
            options={[
              { value: "all", label: "همه مکالمات" },
              { value: "group", label: "گروهی" },
              { value: "direct", label: "خصوصی" },
            ]}
          />
          <span className="toolbar-spacer" />
          <span className="muted small">{formatNumber(rows.length)} مکالمه</span>
        </div>

        {rows.length === 0 ? (
          <EmptyState icon="chat" title="مکالمه‌ای یافت نشد" description="فیلتر یا عبارت جستجو را تغییر دهید." />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <SortHeader label="مکالمه" active={sort.key === "title"} direction={sort.direction} onClick={() => toggleSort("title")} />
                  <th scope="col">اعضا</th>
                  <th scope="col">آخرین پیام</th>
                  <SortHeader label="زمان" active={sort.key === "activity"} direction={sort.direction} onClick={() => toggleSort("activity")} />
                  <SortHeader label="پیام‌ها" active={sort.key === "messages"} direction={sort.direction} onClick={() => toggleSort("messages")} />
                  <th scope="col">رمزنگاری</th>
                  <th scope="col" aria-label="عملیات" />
                </tr>
              </thead>
              <tbody>
                {rows.map((conversation) => (
                  <tr key={conversation.id}>
                    <td>
                      <div className="member-cell">
                        <span className="activity-icon">
                          <Icon name={conversation.kind === "group" ? "users" : "chat"} size={16} />
                        </span>
                        <div className="member-cell-text">
                          <strong>{conversation.title}</strong>
                          <small>
                            {conversation.kind === "group" ? "گروه خانوادگی" : "مکالمه خصوصی"} · {formatNumber(conversation.unread)} خوانده‌نشده
                          </small>
                        </div>
                      </div>
                    </td>
                    <td>
                      <div className="row" style={{ gap: 4 }}>
                        {conversation.memberIds.slice(0, 4).map((memberId) => {
                          const member = state.members.find((entry) => entry.id === memberId);
                          return (
                            <span key={memberId} title={member?.name}>
                              <Avatar name={member?.name ?? "عضو"} hue={member?.hue ?? 160} size={26} />
                            </span>
                          );
                        })}
                        {conversation.memberIds.length > 4 ? (
                          <span className="muted tiny">+{formatNumber(conversation.memberIds.length - 4)}</span>
                        ) : null}
                      </div>
                    </td>
                    <td className="cell-muted" style={{ maxWidth: 260 }}>
                      <span className="small">{conversation.lastMessage}</span>
                    </td>
                    <td className="cell-muted">{timeAgo(conversation.lastAt)}</td>
                    <td className="cell-muted">{formatNumber(conversation.messageCount)}</td>
                    <td>
                      <EncryptionBadge encryption={conversation.encryption} />
                    </td>
                    <td>
                      <div className="row-actions">
                        <a className="btn btn-secondary btn-sm" href={routeHref(`/conversations/${conversation.id}`)}>
                          <Icon name="eye" size={14} />
                          <span>جزئیات</span>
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
    </>
  );
}

export function ConversationDetailPage({ id }: { id: string }) {
  const { state, recordAdminAccess, pushToast } = useStore();
  const conversation = state.conversations.find((entry) => entry.id === id);
  const [accessOpen, setAccessOpen] = useState(false);
  const [granted, setGranted] = useState<{ reason: string; at: string } | null>(null);
  const [search, setSearch] = useState("");
  const [sender, setSender] = useState("all");
  const [kind, setKind] = useState("all");

  if (!conversation) {
    return (
      <Card>
        <EmptyState
          icon="chat"
          title="مکالمه پیدا نشد"
          description="این مکالمه حذف شده یا شناسه آن معتبر نیست."
          action={
            <a className="btn btn-secondary btn-md" href={routeHref("/conversations")}>
              بازگشت به فهرست
            </a>
          }
        />
      </Card>
    );
  }

  const isE2ee = conversation.encryption === "e2ee";
  const memberName = (memberId: string) =>
    state.members.find((member) => member.id === memberId)?.name ?? "ناشناس";
  const messages = state.messages
    .filter((message) => message.conversationId === conversation.id)
    .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  const filteredMessages = messages.filter((message) => {
    const term = search.trim();
    if (term && !isE2ee && !message.text.includes(term) && !(message.attachmentName ?? "").includes(term)) return false;
    if (sender !== "all" && message.senderId !== sender) return false;
    if (kind !== "all" && message.kind !== kind) return false;
    return true;
  });
  const attachments = state.files.filter((file) => file.conversationId === conversation.id);
  const accessHistory = state.adminAccess.filter((entry) => entry.conversationId === conversation.id);
  const canRead = !isE2ee && granted !== null;

  return (
    <>
      <PageHeader
        title={
          <span className="detail-header">
            <span className="activity-icon" style={{ width: 48, height: 48, flexBasis: 48 }}>
              <Icon name={conversation.kind === "group" ? "users" : "chat"} size={22} />
            </span>
            <span className="detail-header-text">
              <span>{conversation.title}</span>
              <span className="row">
                <Badge tone="info">{conversation.kind === "group" ? "گروه" : "خصوصی"}</Badge>
                <EncryptionBadge encryption={conversation.encryption} />
                <span className="muted small">{formatNumber(conversation.memberIds.length)} عضو</span>
              </span>
            </span>
          </span>
        }
        description="مشاهده متادیتای مکالمه و دسترسی مدیریتی تحت کنترل و ثبت‌شده."
        actions={
          <a className="btn btn-ghost btn-md" href={routeHref("/conversations")}>
            بازگشت
          </a>
        }
      />

      <div className="split">
        <div className="stack">
          <Card
            title="پیام‌ها"
            subtitle={`${formatNumber(messages.length)} پیام · ${formatNumber(conversation.attachments)} پیوست`}
            actions={
              <div className="toolbar">
                {!isE2ee ? (
                  granted ? (
                    <Badge tone="ok" dot>
                      دسترسی موقت فعال
                    </Badge>
                  ) : (
                    <Button size="sm" variant="primary" icon="eye" onClick={() => setAccessOpen(true)}>
                      مشاهده محتوای مدیریتی
                    </Button>
                  )
                ) : null}
              </div>
            }
          >
            <div className="toolbar" style={{ marginBottom: 12 }}>
              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder={isE2ee ? "جستجو در این مکالمه (محتوا رمزنگاری‌شده است)" : "جستجو در پیام‌ها…"}
                ariaLabel="جستجوی پیام"
              />
              <Select
                value={sender}
                onChange={setSender}
                ariaLabel="فیلتر فرستنده"
                options={[
                  { value: "all", label: "همه فرستندگان" },
                  ...conversation.memberIds.map((memberId) => ({ value: memberId, label: memberName(memberId) })),
                ]}
              />
              <Select
                value={kind}
                onChange={setKind}
                ariaLabel="فیلتر نوع پیام"
                options={[
                  { value: "all", label: "همه انواع" },
                  { value: "text", label: "متن" },
                  { value: "image", label: "تصویر" },
                  { value: "file", label: "فایل" },
                  { value: "voice", label: "صدا" },
                ]}
              />
            </div>

            {isE2ee ? (
              <div className="encryption-locked">
                <Icon name="lock" size={28} />
                <strong>این مکالمه با رمزنگاری سرتاسری محافظت می‌شود</strong>
                <p className="muted small" style={{ maxWidth: 460 }}>
                  کلید پیام‌ها فقط روی دستگاه‌های مجاز فرستنده و گیرنده وجود دارد و برای کلید عمومی مدیر بسته‌بندی نشده
                  است. بنابراین مدیر امکان رمزگشایی یا دانلود محتوای این مکالمه را ندارد. فراداده (فرستنده و زمان) برای
                  نظارت قابل مشاهده است.
                </p>
              </div>
            ) : !granted ? (
              <div className="callout callout-warn" style={{ marginBottom: 14 }}>
                <Icon name="alertTriangle" size={18} />
                <div>
                  محتوای این مکالمه مدیریت‌شده است، اما مشاهده آن به‌عنوان عملیات حساس نیازمند ثبت دلیل است. پس از تأیید،
                  مشاهده در گزارش حسابرسی ثبت می‌شود.
                </div>
              </div>
            ) : (
              <div className="callout callout-info" style={{ marginBottom: 14 }}>
                <Icon name="info" size={18} />
                <div>
                  این مشاهده در گزارش حسابرسی ثبت شد. دلیل: {granted.reason} · زمان: {formatDateTime(granted.at)}
                </div>
              </div>
            )}

            {filteredMessages.length === 0 ? (
              <EmptyState icon="chat" title="پیامی با این فیلتر نیست" />
            ) : (
              <div className="message-list">
                {filteredMessages.map((message: Message) => {
                  const member = state.members.find((entry) => entry.id === message.senderId);
                  const hidden = isE2ee || (!canRead && message.encryption === "managed");
                  return (
                    <div className="message-row" key={message.id}>
                      <Avatar name={member?.name ?? "عضو"} hue={member?.hue ?? 160} size={32} />
                      <div className="message-bubble-wrap">
                        <div className="message-meta">
                          <strong>{member?.name ?? "ناشناس"}</strong>
                          <span>{formatDateTime(message.at)}</span>
                          <Badge tone={message.encryption === "e2ee" ? "accent" : "info"}>
                            {message.encryption === "e2ee" ? "E2EE" : "مدیریت‌شده"}
                          </Badge>
                        </div>
                        <div className="message-bubble">
                          {hidden ? (
                            <span className="muted">
                              <Icon name="lock" size={14} /> محتوا رمزنگاری‌شده است و در دسترس مدیر نیست.
                            </span>
                          ) : (
                            <>
                              {message.text}
                              {message.attachmentName ? (
                                <span className="message-attachment">
                                  <Icon
                                    name={message.kind === "image" ? "image" : message.kind === "voice" ? "play" : "files"}
                                    size={14}
                                  />
                                  {message.attachmentName}
                                  <span className="badge badge-muted">{kindLabels[message.kind]}</span>
                                </span>
                              ) : null}
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          <Card title="پیوست‌های مکالمه" subtitle="فایل‌های مرتبط با این گفتگو">
            {attachments.length === 0 ? (
              <EmptyState icon="files" title="پیوستی وجود ندارد" />
            ) : (
              <div className="table-wrap">
                <table className="table" style={{ minWidth: 480 }}>
                  <thead>
                    <tr>
                      <th scope="col">فایل</th>
                      <th scope="col">نوع</th>
                      <th scope="col">حجم</th>
                      <th scope="col">رمزنگاری</th>
                      <th scope="col">زمان</th>
                    </tr>
                  </thead>
                  <tbody>
                    {attachments.map((file) => (
                      <tr key={file.id}>
                        <td>
                          <div className="file-cell">
                            <span className="file-icon">
                              <Icon name={file.kind === "image" ? "image" : file.kind === "video" ? "video" : file.kind === "audio" ? "play" : "files"} size={15} />
                            </span>
                            <span className="small">{file.name}</span>
                          </div>
                        </td>
                        <td className="cell-muted">{fileKindLabels[file.kind]}</td>
                        <td className="cell-muted">{formatBytes(file.bytes)}</td>
                        <td>
                          <EncryptionBadge encryption={file.encryption} />
                        </td>
                        <td className="cell-muted">{timeAgo(file.uploadedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>

        <div className="stack">
          <Card title="اطلاعات مکالمه">
            <KeyValue
              rows={[
                { label: "نوع", value: conversation.kind === "group" ? "گروه خانوادگی" : "خصوصی" },
                { label: "تعداد پیام", value: formatNumber(conversation.messageCount) },
                { label: "پیوست‌ها", value: formatNumber(conversation.attachments) },
                { label: "آخرین فعالیت", value: formatDateTime(conversation.lastAt) },
                { label: "حالت رمزنگاری", value: encryptionLabels[conversation.encryption] },
                {
                  label: "سیاست کلید",
                  value: isE2ee ? "فقط دستگاه‌های اعضا" : "کلید مدیریتی مجاز",
                },
              ]}
            />
          </Card>

          <Card title="اعضای مکالمه">
            <ul className="activity-list">
              {conversation.memberIds.map((memberId) => {
                const member = state.members.find((entry) => entry.id === memberId);
                return (
                  <li key={memberId}>
                    <Avatar name={member?.name ?? "عضو"} hue={member?.hue ?? 160} size={30} online={member?.online} />
                    <div className="activity-body">
                      <p>{member?.name ?? "ناشناس"}</p>
                      <p className="muted">{member?.online ? "آنلاین" : member ? timeAgo(member.lastActive) : ""}</p>
                    </div>
                    {memberId === state.admin.memberId ? <Badge tone="accent">شما</Badge> : null}
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card title="سابقه دسترسی مدیریتی" subtitle="ثبت دلیل و زمان مشاهده">
            {accessHistory.length === 0 ? (
              <EmptyState icon="shield" title="دسترسی ثبت نشده" description="هنوز محتوای این مکالمه توسط مدیر مشاهده نشده است." />
            ) : (
              <ul className="timeline">
                {accessHistory.map((entry) => (
                  <li key={entry.id} className="timeline-ok">
                    <p className="timeline-title">{entry.reason}</p>
                    <p className="timeline-meta">{formatDateTime(entry.at)}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="جزئیات فنی رمزنگاری">
            <KeyValue
              rows={[
                { label: "وضعیت", value: isE2ee ? "رمزنگاری سرتاسری" : "مدیریت‌شده" },
                { label: "دسترسی مدیر", value: isE2ee ? "غیرممکن" : "با ثبت دلیل" },
                { label: "پیام‌های قدیمی", value: "سیاست زمان ایجاد حفظ می‌شود" },
                { label: "نسخه کلید عمومی مدیر", value: `v${formatNumber(state.key.version)}` },
              ]}
            />
            <p className="note-box" style={{ marginTop: 10 }}>
              تغییر حالت رمزنگاری فقط بر پیام‌ها و فایل‌های جدید اثر دارد. پیام‌های E2EE قبلی پس از غیرفعال‌سازی دسترسی
              مدیر نیز قابل مشاهده نمی‌شوند.
            </p>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={accessOpen}
        title="مشاهده مدیریتی محتوا"
        description={`محتوای مکالمه «${conversation.title}» نمایش داده می‌شود. این عملیات حساس است و با دلیل شما در گزارش حسابرسی ثبت می‌شود.`}
        confirmLabel="ثبت دلیل و مشاهده"
        tone="primary"
        requireReason
        reasonLabel="دلیل مشاهده محتوا"
        warnings={["مشاهده در گزارش رویدادها ثبت می‌شود.", "این دسترسی به پیام‌های E2EE قبلی گسترش نمی‌یابد."]}
        onClose={() => setAccessOpen(false)}
        onConfirm={(reason) => {
          recordAdminAccess(conversation.id, reason);
          setGranted({ reason, at: new Date().toISOString() });
          setAccessOpen(false);
          pushToast({
            tone: "warning",
            title: "دسترسی مدیریتی فعال شد",
            description: "مشاهده در گزارش حسابرسی ثبت شد.",
          });
        }}
      />
    </>
  );
}
