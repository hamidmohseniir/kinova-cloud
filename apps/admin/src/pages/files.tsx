import { useMemo, useState } from "react";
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
  Progress,
  SearchInput,
  Select,
  SortHeader,
} from "../components/primitives";
import { fileKindLabels, fileStatusLabels } from "../i18n/fa";
import { formatBytes, formatDateTime, formatNumber, timeAgo } from "../lib/format";
import { useStore } from "../state/store";
import type { FileStatus, MediaFile } from "../state/types";

const kindIcon = (file: MediaFile) =>
  file.kind === "image" ? "image" : file.kind === "video" ? "video" : file.kind === "audio" ? "play" : file.kind === "archive" ? "archive" : "files";

const statusTone = (status: FileStatus) =>
  status === "stored" ? "ok" : status === "archived" ? "muted" : status === "orphan" ? "warn" : "bad";

export function FilesPage() {
  const { state, updateFile, deleteFile, cleanupOrphans, pushToast } = useStore();
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState("all");
  const [status, setStatus] = useState("all");
  const [provider, setProvider] = useState("all");
  const [sort, setSort] = useState<{ key: "name" | "size" | "date"; direction: "asc" | "desc" }>({
    key: "date",
    direction: "desc",
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MediaFile | null>(null);
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const defaultProvider = state.providers.find((entry) => entry.isDefault);
  const quotaPercent = defaultProvider?.quota
    ? Math.round((defaultProvider.quota.usedBytes / defaultProvider.quota.totalBytes) * 100)
    : null;

  const providerName = (id: string) => state.providers.find((entry) => entry.id === id)?.name ?? "نامشخص";
  const memberName = (id: string) => state.members.find((entry) => entry.id === id)?.name ?? "سیستم";

  const totalBytes = state.files.reduce((sum, file) => sum + file.bytes, 0);
  const orphanFiles = state.files.filter((file) => file.status === "orphan");
  const orphanBytes = orphanFiles.reduce((sum, file) => sum + file.bytes, 0);

  const rows = useMemo(() => {
    const term = search.trim();
    const filtered = state.files.filter((file) => {
      if (term && !file.name.includes(term)) return false;
      if (kind !== "all" && file.kind !== kind) return false;
      if (status !== "all" && file.status !== status) return false;
      if (provider !== "all" && file.providerId !== provider) return false;
      return true;
    });
    return [...filtered].sort((a, b) => {
      const factor = sort.direction === "asc" ? 1 : -1;
      if (sort.key === "name") return a.name.localeCompare(b.name, "fa") * factor;
      if (sort.key === "size") return (a.bytes - b.bytes) * factor;
      return (new Date(a.uploadedAt).getTime() - new Date(b.uploadedAt).getTime()) * factor;
    });
  }, [state.files, search, kind, status, provider, sort]);

  const toggleSort = (key: "name" | "size" | "date") => {
    setSort((current) =>
      current.key === key
        ? { key, direction: current.direction === "asc" ? "desc" : "asc" }
        : { key, direction: key === "name" ? "asc" : "desc" },
    );
  };

  const selected = state.files.find((file) => file.id === selectedId) ?? null;

  const applyStatus = async (file: MediaFile, next: "archived" | "stored", successTitle: string) => {
    if (busy) return;
    setBusy(file.id);
    const result = await updateFile(file.id, { status: next });
    setBusy(null);
    if (result.ok) pushToast({ tone: "success", title: successTitle, description: file.name });
    else pushToast({ tone: "error", title: "تغییر وضعیت فایل ناموفق", description: result.message });
  };

  const removeFile = async (file: MediaFile) => {
    if (busy) return;
    setBusy(file.id);
    const result = await deleteFile(file.id);
    setBusy(null);
    setDeleteTarget(null);
    if (result.ok) {
      setSelectedId(null);
      pushToast({ tone: "warning", title: "فایل حذف شد", description: file.name });
    } else {
      pushToast({ tone: "error", title: "حذف فایل ناموفق", description: result.message });
    }
  };

  const runCleanup = async () => {
    if (busy) return;
    setBusy("cleanup");
    const result = await cleanupOrphans(orphanFiles.map((file) => file.id));
    setBusy(null);
    setCleanupOpen(false);
    if (result.ok) pushToast({ tone: "success", title: "پاک‌سازی اجرا شد", description: "سرور فایل‌های یتیم واجد شرایط را حذف کرد." });
    else pushToast({ tone: "error", title: "پاک‌سازی ناموفق", description: result.message });
  };

  return (
    <>
      <PageHeader
        title="فایل‌ها و رسانه‌ها"
        description="نگهداری، آرشیو، بازگردانی، پاک‌سازی یتیم‌ها و حذف فایل با تأیید. جزئیات فایل به محتوای رمزنگاری‌شده دسترسی نمی‌دهد."
        meta={
          <>
            <Badge tone="info">{formatNumber(state.files.length)} فایل</Badge>
            <Badge tone="muted">{formatBytes(totalBytes)}</Badge>
            {orphanFiles.length > 0 ? <Badge tone="warn" dot>{formatNumber(orphanFiles.length)} یتیم</Badge> : null}
          </>
        }
        actions={
          orphanFiles.length > 0 ? (
            <Button variant="secondary" icon="trash" onClick={() => setCleanupOpen(true)}>
              پاک‌سازی فایل‌های یتیم
            </Button>
          ) : null
        }
      />

      {defaultProvider?.quota && quotaPercent !== null ? (
        <Card title="فضای ذخیره‌سازی" subtitle={`ارائه‌دهنده پیش‌فرض: ${defaultProvider.name}`}>
          <div className="provider-quota">
            <div className="row between">
              <span>
                {formatBytes(defaultProvider.quota.usedBytes)} از {formatBytes(defaultProvider.quota.totalBytes)}
              </span>
              <strong>{formatNumber(quotaPercent)}٪</strong>
            </div>
            <Progress
              value={quotaPercent}
              tone={quotaPercent >= 90 ? "bad" : quotaPercent >= 80 ? "warn" : "accent"}
              label="مصرف فضای ذخیره‌سازی"
            />
            <p className="muted small">
              {formatBytes(Math.max(0, defaultProvider.quota.totalBytes - defaultProvider.quota.usedBytes))} فضای باقی‌مانده
            </p>
          </div>
          {quotaPercent >= 80 ? (
            <div className="callout callout-warn" style={{ marginTop: 10 }}>
              <Icon name="alertTriangle" size={18} />
              <div>فضای ذخیره‌سازی در آستانه هشدار است. پاک‌سازی، آرشیو یا مهاجرت فایل‌های بزرگ را بررسی کنید.</div>
            </div>
          ) : null}
        </Card>
      ) : null}

      <Card>
        <div className="filter-bar">
          <SearchInput value={search} onChange={setSearch} placeholder="جستجوی نام فایل…" ariaLabel="جستجوی فایل" />
          <Select
            value={kind}
            onChange={setKind}
            ariaLabel="فیلتر نوع فایل"
            options={[
              { value: "all", label: "همه انواع" },
              { value: "image", label: "تصویر" },
              { value: "video", label: "ویدیو" },
              { value: "audio", label: "صدا" },
              { value: "document", label: "سند" },
              { value: "archive", label: "آرشیو" },
            ]}
          />
          <Select
            value={status}
            onChange={setStatus}
            ariaLabel="فیلتر وضعیت"
            options={[
              { value: "all", label: "همه وضعیت‌ها" },
              { value: "stored", label: "ذخیره‌شده" },
              { value: "archived", label: "آرشیو" },
              { value: "orphan", label: "یتیم" },
              { value: "deleted", label: "حذف‌شده" },
            ]}
          />
          <Select
            value={provider}
            onChange={setProvider}
            ariaLabel="فیلتر ارائه‌دهنده"
            options={[
              { value: "all", label: "همه ارائه‌دهندگان" },
              ...state.providers.map((entry) => ({ value: entry.id, label: entry.name })),
            ]}
          />
          <span className="toolbar-spacer" />
          <span className="muted small">{formatNumber(rows.length)} فایل</span>
        </div>

        {rows.length === 0 ? (
          <EmptyState icon="files" title="فایلی یافت نشد" description="فیلترها یا عبارت جستجو را تغییر دهید." />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <SortHeader label="فایل" active={sort.key === "name"} direction={sort.direction} onClick={() => toggleSort("name")} />
                  <th scope="col">فرستنده</th>
                  <SortHeader label="حجم" active={sort.key === "size"} direction={sort.direction} onClick={() => toggleSort("size")} />
                  <th scope="col">ارائه‌دهنده</th>
                  <th scope="col">رمزنگاری</th>
                  <th scope="col">وضعیت</th>
                  <SortHeader label="زمان" active={sort.key === "date"} direction={sort.direction} onClick={() => toggleSort("date")} />
                  <th scope="col" aria-label="عملیات" />
                </tr>
              </thead>
              <tbody>
                {rows.map((file) => (
                  <tr key={file.id}>
                    <td>
                      <div className="file-cell">
                        <span className="file-icon">
                          <Icon name={kindIcon(file)} size={15} />
                        </span>
                        <div className="member-cell-text">
                          <strong className="small">{file.name}</strong>
                          <small>{fileKindLabels[file.kind]}</small>
                        </div>
                      </div>
                    </td>
                    <td className="cell-muted">{memberName(file.senderId)}</td>
                    <td className="cell-muted">{formatBytes(file.bytes)}</td>
                    <td className="cell-muted small">{providerName(file.providerId)}</td>
                    <td>
                      <Badge tone={file.encryption === "e2ee" ? "accent" : "info"}>
                        {file.encryption === "e2ee" ? "E2EE" : "مدیریت‌شده"}
                      </Badge>
                    </td>
                    <td>
                      <Badge tone={statusTone(file.status)} dot>
                        {fileStatusLabels[file.status]}
                      </Badge>
                    </td>
                    <td className="cell-muted">{timeAgo(file.uploadedAt)}</td>
                    <td>
                      <div className="row-actions">
                        <Button size="sm" variant="secondary" icon="eye" onClick={() => setSelectedId(file.id)}>
                          جزئیات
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

      <Modal open={selected !== null} title={selected?.name ?? ""} onClose={() => setSelectedId(null)}>
        {selected ? (
          <>
            <KeyValue
              rows={[
                { label: "نوع", value: fileKindLabels[selected.kind] },
                { label: "حجم", value: formatBytes(selected.bytes) },
                { label: "فرستنده", value: memberName(selected.senderId) },
                { label: "ارائه‌دهنده", value: providerName(selected.providerId) },
                { label: "رمزنگاری", value: selected.encryption === "e2ee" ? "رمزنگاری سرتاسری" : "مدیریت‌شده" },
                { label: "وضعیت", value: fileStatusLabels[selected.status] },
                { label: "زمان بارگذاری", value: formatDateTime(selected.uploadedAt) },
                {
                  label: "مکالمه",
                  value: selected.conversationId
                    ? state.conversations.find((entry) => entry.id === selected.conversationId)?.title ?? "—"
                    : "بدون مکالمه (یتیم)",
                },
              ]}
            />
            <div className="callout callout-info" style={{ marginBottom: 12 }}>
              <Icon name="info" size={16} />
              <div className="small">
                مهاجرت فایل بین ارائه‌دهنده‌ها در API فعلی پشتیبانی نمی‌شود. تغییر ارائه‌دهنده پیش‌فرض فقط مقصد
                بارگذاری‌های جدید است و این فایل را جابه‌جا نمی‌کند.
              </div>
            </div>
            <div className="actions">
              <Button
                variant="secondary"
                icon="archive"
                disabled={busy !== null || selected.status === "archived"}
                onClick={() => void applyStatus(selected, "archived", "فایل آرشیو شد")}
              >
                {busy === selected.id ? "در حال اجرا…" : "آرشیو"}
              </Button>
              <Button
                variant="ghost"
                icon="refresh"
                disabled={busy !== null || selected.status === "stored"}
                onClick={() => void applyStatus(selected, "stored", "فایل بازگردانی شد")}
              >
                بازگردانی از آرشیو
              </Button>
              <Button variant="danger" icon="trash" disabled={busy !== null} onClick={() => setDeleteTarget(selected)}>
                حذف
              </Button>
            </div>
          </>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null}
        title="حذف فایل"
        description={`فایل «${deleteTarget?.name ?? ""}» از فضای ذخیره‌سازی حذف می‌شود. این عملیات قابل بازگشت نیست.`}
        confirmLabel="حذف فایل"
        tone="danger"
        warnings={["فایل از ارائه‌دهنده فعلی حذف می‌شود.", "بازیابی از نسخه پشتیبان برای فایل‌ها در API فعلی پشتیبانی نمی‌شود.", "حذف در گزارش رویدادها ثبت می‌شود."]}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) void removeFile(deleteTarget);
        }}
      />

      <ConfirmDialog
        open={cleanupOpen}
        title="پاک‌سازی فایل‌های یتیم"
        description={`${formatNumber(orphanFiles.length)} فایل بدون مکالمه (${formatBytes(orphanBytes)}) حذف خواهد شد.`}
        confirmLabel="پاک‌سازی"
        tone="danger"
        warnings={["فایل‌های یتیم ممکن است هنوز در دستگاه اعضا کش شده باشند.", "این عملیات قابل بازگشت نیست و در گزارش رویدادها ثبت می‌شود."]}
        onClose={() => setCleanupOpen(false)}
        onConfirm={() => void runCleanup()}
      />
    </>
  );
}
