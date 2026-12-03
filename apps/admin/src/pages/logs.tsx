import { useMemo, useState } from "react";
import { Icon } from "../components/Icon";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  KeyValue,
  Modal,
  PageHeader,
  SearchInput,
  Select,
  SectionHint,
} from "../components/primitives";
import {
  eventTypeLabels,
  logResultLabels,
  logSeverityLabels,
} from "../i18n/fa";
import { formatDateTime, formatNumber, timeAgo } from "../lib/format";
import { useStore } from "../state/store";
import type { LogEvent } from "../state/types";

const severityTone = (severity: LogEvent["severity"]) =>
  severity === "critical" ? "bad" : severity === "warning" ? "warn" : "info";

const resultTone = (result: LogEvent["result"]) =>
  result === "success" ? "ok" : result === "denied" ? "warn" : "bad";

export function LogsPage() {
  const { state, pushToast } = useStore();
  const [search, setSearch] = useState("");
  const [type, setType] = useState("all");
  const [severity, setSeverity] = useState("all");
  const [result, setResult] = useState("all");
  const [selected, setSelected] = useState<LogEvent | null>(null);

  const typeOptions = useMemo(() => {
    const types = Array.from(new Set(state.events.map((event) => event.type)));
    return [{ value: "all", label: "همه انواع" }, ...types.map((entry) => ({ value: entry, label: eventTypeLabels[entry] ?? entry }))];
  }, [state.events]);

  const rows = useMemo(() => {
    const term = search.trim();
    return state.events
      .filter((event) => {
        if (term && !`${event.actor} ${event.target} ${event.detail}`.includes(term)) return false;
        if (type !== "all" && event.type !== type) return false;
        if (severity !== "all" && event.severity !== severity) return false;
        if (result !== "all" && event.result !== result) return false;
        return true;
      })
      .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
  }, [state.events, search, type, severity, result]);

  const exportCsv = () => {
    const header = ["id", "at", "actor", "type", "target", "result", "severity", "detail"];
    const escape = (value: string) => `"${value.replace(/"/g, '""')}"`;
    const lines = [header.join(","), ...rows.map((event) => header.map((key) => escape(String(event[key as keyof LogEvent]))).join(","))];
    const blob = new Blob([`\uFEFF${lines.join("\r\n")}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "kinova-audit-log.csv";
    link.click();
    URL.revokeObjectURL(url);
    pushToast({ tone: "success", title: "خروجی CSV آماده شد", description: `${formatNumber(rows.length)} رخداد خروجی گرفته شد.` });
  };

  return (
    <>
      <PageHeader
        title="گزارش فعالیت‌ها و خطاها"
        description="رویدادهای مدیریتی، امنیتی و خطاها با فیلتر و جزئیات. گزارش از سمت سرور فقط-افزودنی است و از این رابط قابل ویرایش یا حذف نیست."
        meta={
          <>
            <Badge tone="info">{formatNumber(state.events.length)} رخداد</Badge>
            <Badge tone="bad" dot>
              {formatNumber(state.events.filter((event) => event.severity === "critical").length)} بحرانی
            </Badge>
          </>
        }
        actions={
          <Button variant="secondary" icon="download" onClick={exportCsv} disabled={rows.length === 0}>
            خروجی CSV
          </Button>
        }
      />

      <SectionHint>
        گزارش حسابرسی از سمت سرور فقط-افزودنی است و امکان ویرایش یا حذف رخداد در این رابط وجود ندارد. خروجی CSV در
        مرورگر از رخدادهای بارگذاری‌شده ساخته می‌شود؛ API فعلی خروجی سرورساید ارائه نمی‌دهد.
      </SectionHint>

      <Card>
        <div className="filter-bar">
          <SearchInput value={search} onChange={setSearch} placeholder="جستجو در عامل، هدف یا جزئیات…" ariaLabel="جستجوی رخداد" />
          <Select value={type} onChange={setType} ariaLabel="فیلتر نوع رخداد" options={typeOptions} />
          <Select
            value={severity}
            onChange={setSeverity}
            ariaLabel="فیلتر شدت"
            options={[
              { value: "all", label: "همه شدت‌ها" },
              { value: "info", label: "اطلاع" },
              { value: "warning", label: "هشدار" },
              { value: "critical", label: "بحرانی" },
            ]}
          />
          <Select
            value={result}
            onChange={setResult}
            ariaLabel="فیلتر نتیجه"
            options={[
              { value: "all", label: "همه نتایج" },
              { value: "success", label: "موفق" },
              { value: "failure", label: "ناموفق" },
              { value: "denied", label: "رد دسترسی" },
            ]}
          />
          <span className="toolbar-spacer" />
          <span className="muted small">{formatNumber(rows.length)} رخداد</span>
        </div>

        {rows.length === 0 ? (
          <EmptyState
            icon="list"
            title={state.events.length === 0 ? "رخدادی از API دریافت نشد" : "رخدادی با این فیلتر نیست"}
            description={
              state.events.length === 0
                ? "گزارش حسابرسی خالی است یا هنوز بارگذاری نشده است."
                : "فیلترها یا عبارت جستجو را تغییر دهید."
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">زمان</th>
                  <th scope="col">عامل</th>
                  <th scope="col">نوع</th>
                  <th scope="col">هدف</th>
                  <th scope="col">نتیجه</th>
                  <th scope="col">شدت</th>
                  <th scope="col" aria-label="جزئیات" />
                </tr>
              </thead>
              <tbody>
                {rows.map((event) => (
                  <tr key={event.id}>
                    <td className="cell-muted">
                      <div>{timeAgo(event.at)}</div>
                      <div className="muted tiny">{formatDateTime(event.at)}</div>
                    </td>
                    <td className="cell-muted small">{event.actor}</td>
                    <td className="small">{eventTypeLabels[event.type] ?? event.type}</td>
                    <td className="cell-muted small">{event.target}</td>
                    <td>
                      <Badge tone={resultTone(event.result)}>{logResultLabels[event.result]}</Badge>
                    </td>
                    <td>
                      <Badge tone={severityTone(event.severity)} dot>
                        {logSeverityLabels[event.severity]}
                      </Badge>
                    </td>
                    <td>
                      <div className="row-actions">
                        <Button size="sm" variant="ghost" icon="eye" onClick={() => setSelected(event)}>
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

      <Modal open={selected !== null} title="جزئیات رخداد" description={selected ? eventTypeLabels[selected.type] ?? selected.type : undefined} onClose={() => setSelected(null)}>
        {selected ? (
          <>
            <KeyValue
              rows={[
                { label: "شناسه رخداد", value: <span className="ltr-text mono small">{selected.id}</span> },
                { label: "زمان ثبت", value: formatDateTime(selected.at) },
                { label: "عامل", value: selected.actor },
                { label: "نوع", value: eventTypeLabels[selected.type] ?? selected.type },
                { label: "هدف", value: selected.target },
                { label: "نتیجه", value: logResultLabels[selected.result] },
                { label: "شدت", value: logSeverityLabels[selected.severity] },
                {
                  label: "یکپارچگی",
                  value: (
                    <span className="row" style={{ gap: 6 }}>
                      <Icon name="shieldCheck" size={15} />
                      ثبت‌شده در گزارش حسابرسی سرور (بدون امکان ویرایش از پنل)
                    </span>
                  ),
                },
              ]}
            />
            <h3 className="small-heading">شرح</h3>
            <p className="small">{selected.detail}</p>
          </>
        ) : null}
      </Modal>
    </>
  );
}
