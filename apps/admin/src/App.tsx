import { useCallback, useEffect, useState } from "react";
import { Icon } from "./components/Icon";
import { EmptyState, ToastHost } from "./components/primitives";
import { pageTitles } from "./i18n/fa";
import { Header, Sidebar } from "./layout";
import { bootstrapApi, ConfigError, type ApiRuntime } from "./lib/api";
import { currentRoute, routeHref, type RouteState } from "./lib/router";
import { BackupPage } from "./pages/backup";
import { ConversationDetailPage, ConversationsPage } from "./pages/conversations";
import { DashboardPage } from "./pages/dashboard";
import { DevicesPage } from "./pages/devices";
import { FilesPage } from "./pages/files";
import { LogsPage } from "./pages/logs";
import { MemberDetailPage, MembersPage } from "./pages/members";
import { MonitoringPage } from "./pages/monitoring";
import { ProfilePage } from "./pages/profile";
import { ProvidersPage } from "./pages/providers";
import { SecurityPage } from "./pages/security";
import { SettingsPage } from "./pages/settings";
import { RealStoreProvider } from "./state/real-store";
import { MockStoreProvider } from "./state/store";
import { useStore } from "./state/context";
import type { PageKey, Theme } from "./state/types";

const THEME_KEY = "kinova.admin.theme";
const SIDEBAR_KEY = "kinova.admin.sidebar-collapsed";

function readTheme(): Theme {
  try {
    return window.localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_KEY) === "1";
  } catch {
    return false;
  }
}

function PageNotFound({ path }: { path: string }) {
  return (
    <div className="card">
      <EmptyState
        icon="alertCircle"
        title="صفحه پیدا نشد"
        description={`مسیر «${path}» در پنل مدیریت وجود ندارد.`}
        action={
          <a className="btn btn-secondary btn-md" href={routeHref("/dashboard")}>
            بازگشت به داشبورد
          </a>
        }
      />
    </div>
  );
}

const configErrorLabels: Record<string, string> = {
  config_unreachable: "فایل پیکربندی زمان اجرا بارگذاری نشد.",
  config_invalid: "فایل پیکربندی زمان اجرا معتبر نیست.",
  config_incompatible: "نسخه پیکربندی زمان اجرا با این پنل سازگار نیست.",
  origin_invalid: "نشانی API نامعتبر است یا از HTTPS استفاده نمی‌کند.",
  discovery_failed: "نشانی API پاسخ نداد یا endpoint کشف نصب پیدا نشد.",
  discovery_invalid: "پاسخ endpoint کشف نصب با قرارداد سازگار نیست.",
  installation_mismatch: "هویت نصب یا مبدا معتبر API با پیکربندی مطابقت ندارد.",
  api_version_mismatch: "نسخه API نصب با این نسخه پنل سازگار نیست.",
};

function BootError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const code = error instanceof ConfigError ? error.code : "config_unreachable";
  return (
    <div className="auth-screen">
      <div className="auth-card card">
        <span className="auth-error-icon" aria-hidden="true">
          <Icon name="alertTriangle" size={26} />
        </span>
        <h1 className="auth-title">اتصال به نصب ممکن نیست</h1>
        <p className="muted small">{configErrorLabels[code] ?? "پیکربندی زمان اجرا معتبر نیست."}</p>
        <p className="muted tiny mono">{error.message}</p>
        <div className="stack" style={{ gap: 8 }}>
          <button className="btn btn-primary btn-md" type="button" onClick={onRetry}>
            تلاش دوباره
          </button>
          <button className="btn btn-secondary btn-md" type="button" onClick={() => window.location.reload()}>
            بارگذاری مجدد صفحه
          </button>
        </div>
        <p className="muted tiny">
          این پنل عمداً به API دیگری متصل نمی‌شود. پیکربندی میزبانی یا نشانی API این نصب را بررسی کنید.
        </p>
      </div>
    </div>
  );
}

function SetupRequired({ runtime }: { runtime: Extract<ApiRuntime, { mode: "real" }> }) {
  return (
    <div className="auth-screen">
      <div className="auth-card card">
        <h1 className="auth-title">نصب هنوز راه‌اندازی نشده است</h1>
        <p className="muted small">
          API نصب <span className="mono">{runtime.config.installationId}</span> پاسخ می‌دهد اما فرایند راه‌اندازی
          اولیه کامل نشده است. ابتدا نصاب رسمی کینووا را اجرا کنید.
        </p>
        <div className="auth-meta">
          <span>محیط: {runtime.config.environment}</span>
          <span className="mono">{runtime.client.baseUrl || window.location.origin}</span>
        </div>
      </div>
    </div>
  );
}

function BootScreen() {
  return (
    <div className="boot-screen">
      <div className="stack" style={{ gap: 10, alignItems: "center" }}>
        <span className="brand-mark">K</span>
        <p>در حال شناسایی نصب کینووا…</p>
      </div>
    </div>
  );
}

function Shell() {
  const { status, mode, config, sectionErrors, lastLoadedAt, refresh } = useStore();
  const [route, setRoute] = useState<RouteState>(currentRoute);
  const [theme, setTheme] = useState<Theme>(readTheme);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const onHashChange = () => {
      setRoute(currentRoute());
      setMobileOpen(false);
      window.scrollTo({ top: 0 });
    };
    if (!window.location.hash) {
      window.location.hash = routeHref("/dashboard");
    }
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem(THEME_KEY, theme);
    } catch {
      // storage can be unavailable in hardened environments
    }
  }, [theme]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_KEY, collapsed ? "1" : "0");
    } catch {
      // storage can be unavailable in hardened environments
    }
  }, [collapsed]);

  useEffect(() => {
    const title = pageTitles[route.page as PageKey];
    document.title = title ? `${title} — کینووا` : "کینووا — پنل مدیریت";
  }, [route.page]);

  const renderPage = () => {
    switch (route.page) {
      case "dashboard":
        return <DashboardPage />;
      case "members":
        return route.id ? <MemberDetailPage id={route.id} /> : <MembersPage />;
      case "devices":
        return <DevicesPage />;
      case "conversations":
        return route.id ? <ConversationDetailPage id={route.id} /> : <ConversationsPage />;
      case "files":
        return <FilesPage />;
      case "providers":
        return <ProvidersPage />;
      case "backup":
        return <BackupPage />;
      case "settings":
        return <SettingsPage />;
      case "monitoring":
        return <MonitoringPage />;
      case "logs":
        return <LogsPage />;
      case "security":
        return <SecurityPage />;
      case "profile":
        return <ProfilePage theme={theme} onThemeChange={setTheme} />;
      default:
        return <PageNotFound path={route.path} />;
    }
  };

  const errorEntries = Object.entries(sectionErrors);
  const loadingFirst = status === "loading" && !lastLoadedAt;

  return (
    <div className="app-shell">
      <Sidebar
        page={route.page}
        collapsed={collapsed}
        onToggleCollapse={() => setCollapsed((value) => !value)}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />
      <div className="main-column">
        <Header
          page={route.page}
          id={route.id}
          theme={theme}
          onToggleTheme={() => setTheme((value) => (value === "dark" ? "light" : "dark"))}
          onOpenSidebar={() => setMobileOpen(true)}
        />
        <main className="content" id="content">
          {mode === "mock" ? (
            <div className="banner banner-warn" role="status">
              <Icon name="alertTriangle" size={17} />
              <span>حالت نمایشی توسعه فعال است؛ هیچ داده‌ای از API واقعی خوانده یا نوشته نمی‌شود.</span>
            </div>
          ) : null}
          {mode === "real" && config ? (
            <div className="runtime-strip" role="status">
              <span className={`env-badge env-${config.environment}`}>{config.environment}</span>
              <span className="mono tiny">{config.installationId}</span>
              <span className="muted tiny">
                {config.source === "same-origin"
                  ? "API همان مبدا"
                  : config.source === "runtime-file"
                    ? "API از فایل زمان اجرا"
                    : "API از تنظیمات توسعه"}
              </span>
              {lastLoadedAt ? <span className="muted tiny">آخرین بارگذاری: {lastLoadedAt}</span> : null}
            </div>
          ) : null}
          {errorEntries.length > 0 ? (
            <div className="banner banner-warn" role="alert">
              <Icon name="alertCircle" size={17} />
              <div className="stack" style={{ gap: 2, flex: 1 }}>
                <strong>بخشی از داده‌ها بارگذاری نشد ({errorEntries.length} بخش)</strong>
                {errorEntries.slice(0, 3).map(([section, message]) => (
                  <span className="tiny" key={section}>
                    {section}: {message}
                  </span>
                ))}
              </div>
              <button className="btn btn-secondary btn-sm" type="button" onClick={() => void refresh()}>
                تلاش دوباره
              </button>
            </div>
          ) : null}
          {loadingFirst ? (
            <div className="card boot-inline">
              <p className="muted small">در حال خواندن داده‌ها از API نصب…</p>
            </div>
          ) : (
            renderPage()
          )}
        </main>
      </div>
      <ToastHost />
    </div>
  );
}

export function App() {
  const [runtime, setRuntime] = useState<ApiRuntime | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setRuntime(null);
    setError(null);
    void bootstrapApi()
      .then((result) => {
        if (alive) setRuntime(result);
      })
      .catch((reason: unknown) => {
        if (!alive) return;
        setError(reason instanceof Error ? reason : new Error("Runtime configuration failed."));
      });
    return () => {
      alive = false;
    };
  }, [attempt]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  if (error) return <BootError error={error} onRetry={retry} />;
  if (!runtime) return <BootScreen />;
  if (runtime.mode === "mock") {
    return (
      <MockStoreProvider>
        <Shell />
      </MockStoreProvider>
    );
  }
  if (!runtime.config.setupCompleted) return <SetupRequired runtime={runtime} />;
  return (
    <RealStoreProvider runtime={runtime}>
      <Shell />
    </RealStoreProvider>
  );
}