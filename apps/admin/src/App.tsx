import { useEffect, useState } from "react";
import { EmptyState, ToastHost } from "./components/primitives";
import { pageTitles } from "./i18n/fa";
import { Header, Sidebar } from "./layout";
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
import { StoreProvider } from "./state/store";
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

function Shell() {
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
          {renderPage()}
        </main>
      </div>
      <ToastHost />
    </div>
  );
}

export function App() {
  return (
    <StoreProvider>
      <Shell />
    </StoreProvider>
  );
}
