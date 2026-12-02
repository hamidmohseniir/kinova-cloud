import { Icon } from "../components/Icon";
import {
  Avatar,
  Badge,
  Button,
  Card,
  KeyValue,
  PageHeader,
  SectionHint,
} from "../components/primitives";
import { copy } from "../i18n/fa";
import { formatDateTime, formatNumber, timeAgo } from "../lib/format";
import { routeHref } from "../lib/router";
import { useStore } from "../state/store";
import type { Theme } from "../state/types";

export function ProfilePage({ theme, onThemeChange }: { theme: Theme; onThemeChange: (theme: Theme) => void }) {
  const { state, pushToast } = useStore();
  const failedLogins = state.loginHistory.filter((record) => record.result === "failed").length;

  return (
    <>
      <PageHeader
        title="پروفایل مدیر"
        description="اطلاعات حساب، امنیت، نشست‌ها و ترجیحات ظاهر و زبان."
        meta={<Badge tone="accent">هویت مدیریتی مستقل از نقش خانوادگی</Badge>}
        actions={
          <a className="btn btn-secondary btn-md" href={routeHref("/security")}>
            <Icon name="shield" size={16} />
            <span>تنظیمات امنیتی</span>
          </a>
        }
      />

      <Card>
        <div className="profile-header">
          <Avatar name={state.admin.name} hue={158} size={78} />
          <div className="profile-header-text">
            <h2>{state.admin.name}</h2>
            <p className="muted">{state.admin.role}</p>
            <div className="row" style={{ gap: 6 }}>
              <Badge tone={state.admin.mfaEnabled ? "ok" : "bad"} dot>
                {state.admin.mfaEnabled ? "MFA فعال" : "MFA غیرفعال"}
              </Badge>
              <Badge tone="info">نقش خانوادگی: عضو عادی</Badge>
            </div>
          </div>
          <div className="profile-header-actions">
            <Button
              variant="secondary"
              icon="image"
              onClick={() =>
                pushToast({
                  tone: "info",
                  title: "تغییر تصویر پروفایل",
                  description: "بارگذاری تصویر به سرویس پروفایل Backend نیاز دارد و در این نمونه غیرفعال است.",
                })
              }
            >
              تغییر تصویر
            </Button>
          </div>
        </div>
      </Card>

      <div className="split">
        <div className="stack">
          <Card title="اطلاعات حساب">
            <KeyValue
              rows={[
                { label: "نام نمایشی", value: state.admin.name },
                { label: "ایمیل", value: <span className="ltr-text">{state.admin.email}</span> },
                { label: "نقش مدیریتی", value: state.admin.role },
                { label: "عضو خانواده", value: "بله — با نقش خانوادگی عادی" },
                { label: "تاریخ عضویت", value: formatDateTime(state.admin.createdAt) },
                { label: "آخرین ورود", value: formatDateTime(state.admin.lastLogin) },
              ]}
            />
            <SectionHint>
              هویت مدیریتی جدا از نقش خانوادگی است: مدیر می‌تواند عضو عادی خانواده باشد، اما اختیارات مدیریتی جداگانه
              حسابرسی می‌شود. ویرایش اطلاعات هویتی در نسخه واقعی از سرویس حساب انجام می‌شود.
            </SectionHint>
          </Card>

          <Card title="امنیت حساب" subtitle="خلاصه وضعیت">
            <KeyValue
              rows={[
                { label: "احراز هویت دومرحله‌ای", value: state.admin.mfaEnabled ? "فعال" : "غیرفعال" },
                { label: "ورودهای ناموفق اخیر", value: formatNumber(failedLogins) },
                { label: "نشست‌های فعال", value: formatNumber(state.sessions.length) },
                { label: "نسخه کلید مدیریتی", value: `v${formatNumber(state.key.version)}` },
              ]}
            />
            <div className="row" style={{ gap: 8, marginTop: 10 }}>
              <a className="btn btn-ghost btn-sm" href={routeHref("/security")}>
                <Icon name="lock" size={15} />
                <span>تغییر رمز و نشست‌ها</span>
              </a>
              <a className="btn btn-ghost btn-sm" href={routeHref("/logs")}>
                <Icon name="list" size={15} />
                <span>تاریخچه ورود</span>
              </a>
            </div>
          </Card>

          <Card title="نشست‌های اخیر">
            <ul className="activity-list">
              {state.sessions.slice(0, 4).map((session) => (
                <li key={session.id}>
                  <span className="activity-icon">
                    <Icon name={session.device.includes("Mac") ? "laptop" : "phone"} size={16} />
                  </span>
                  <div className="activity-body">
                    <p>{session.device}</p>
                    <p className="muted">
                      {session.location} · {timeAgo(session.lastActive)}
                    </p>
                  </div>
                  {session.current ? <Badge tone="accent">جاری</Badge> : null}
                </li>
              ))}
            </ul>
          </Card>
        </div>

        <div className="stack">
          <Card title="ظاهر" subtitle="روشن یا تاریک — ذخیره در مرورگر">
            <div className="choice-grid">
              <button
                type="button"
                className={`theme-card ${theme === "dark" ? "selected" : ""}`.trim()}
                onClick={() => onThemeChange("dark")}
                aria-pressed={theme === "dark"}
              >
                <span className="theme-swatch theme-swatch-dark" aria-hidden="true" />
                <span className="row" style={{ gap: 6 }}>
                  <Icon name="moon" size={15} />
                  <span>{copy.themeDark}</span>
                </span>
              </button>
              <button
                type="button"
                className={`theme-card ${theme === "light" ? "selected" : ""}`.trim()}
                onClick={() => onThemeChange("light")}
                aria-pressed={theme === "light"}
              >
                <span className="theme-swatch theme-swatch-light" aria-hidden="true" />
                <span className="row" style={{ gap: 6 }}>
                  <Icon name="sun" size={15} />
                  <span>{copy.themeLight}</span>
                </span>
              </button>
            </div>
            <SectionHint>ترجیح ظاهر فقط در همین مرورگر ذخیره می‌شود و از پنل بالای صفحه هم قابل تغییر است.</SectionHint>
          </Card>

          <Card title="زبان و جهت" subtitle="فارسی (RTL)">
            <div className="setting-row">
              <div className="setting-text">
                <strong className="small">زبان رابط</strong>
                <p className="muted small">ساختار آماده افزودن انگلیسی و چیدمان LTR است.</p>
              </div>
              <Badge tone="info">فارسی — RTL</Badge>
            </div>
            <div className="setting-row">
              <div className="setting-text">
                <strong className="small">English (LTR)</strong>
                <p className="muted small">در این نسخه رابط، ترجمه انگلیسی نصب نشده است.</p>
              </div>
              <Button
                size="sm"
                variant="ghost"
                disabled
                onClick={() => undefined}
              >
                به‌زودی
              </Button>
            </div>
            <SectionHint>
              صفحات و اجزا با جهت منطقی (start/end) پیاده‌سازی شده‌اند؛ افزودن بسته ترجمه انگلیسی بدون بازنویسی ساختار
              امکان‌پذیر است.
            </SectionHint>
          </Card>

          <Card title="درباره این نسخه">
            <p className="small">{copy.prototypeNotice}</p>
            <p className="small muted">
              {copy.appName} — {copy.tagline} · {copy.adminPanel}
            </p>
          </Card>
        </div>
      </div>
    </>
  );
}
