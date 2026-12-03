import { useEffect, useRef, useState } from "react";
import { Icon } from "./components/Icon";
import { Avatar, Badge, IconButton } from "./components/primitives";
import { copy, navGroups, pageTitles } from "./i18n/fa";
import { eventTypeLabels, healthStatusLabels } from "./i18n/fa";
import { formatDateTime, timeAgo } from "./lib/format";
import { routeHref } from "./lib/router";
import { useStore } from "./state/store";
import type { PageKey, Theme } from "./state/types";

export function Sidebar({
  page,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
}: {
  page: string;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}) {
  const { state } = useStore();
  const defaultProvider = state.providers.find((entry) => entry.isDefault);
  const healthTone = state.health.some((service) => service.status === "down")
    ? "bad"
    : state.health.some((service) => service.status === "degraded")
      ? "warn"
      : state.health.length > 0
        ? "ok"
        : "warn";
  const healthLabel =
    state.health.length === 0
      ? "بدون داده سلامت"
      : healthTone === "ok"
        ? "سامانه فعال"
        : healthTone === "warn"
          ? "نیازمند بررسی"
          : "سامانه با اختلال";
  return (
    <>
      {mobileOpen ? <div className="sidebar-backdrop" onClick={onCloseMobile} role="presentation" /> : null}
      <aside
        className={`sidebar ${collapsed ? "is-collapsed" : ""} ${mobileOpen ? "is-mobile-open" : ""}`.trim()}
        aria-label="منوی اصلی"
      >
        <div className="sidebar-brand">
          <a href={routeHref("/dashboard")} className="brand" aria-label="کینووا — داشبورد">
            <span className="brand-mark" aria-hidden="true">
              K
            </span>
            <span className="brand-text">
              <strong>{copy.appName}</strong>
              <small>{copy.adminPanel}</small>
            </span>
          </a>
          <IconButton
            label="بستن منو"
            icon="x"
            className="sidebar-mobile-close"
            onClick={onCloseMobile}
          />
        </div>

        <nav className="sidebar-nav">
          {navGroups.map((group) => (
            <div className="nav-group" key={group.title}>
              <span className="nav-group-title">{group.title}</span>
              {group.items.map((item) => (
                <a
                  key={item.key}
                  href={routeHref(`/${item.key}`)}
                  className={`nav-item ${page === item.key ? "is-active" : ""}`.trim()}
                  aria-current={page === item.key ? "page" : undefined}
                  title={collapsed ? item.label : undefined}
                  onClick={onCloseMobile}
                >
                  <Icon name={item.icon} size={19} />
                  <span className="nav-label">{item.label}</span>
                  {item.key === "logs" && state.events[0] ? (
                    <span className="nav-dot" aria-label="رویداد جدید" />
                  ) : null}
                </a>
              ))}
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-status">
            <span className={`status-line health-${healthTone}`}>
              <span className="dot" />
              <span className="nav-label">{healthLabel}</span>
            </span>
            <span className="status-line muted">
              <Icon name="cloud" size={15} />
              <span className="nav-label">{defaultProvider?.name ?? "بدون ذخیره‌سازی"}</span>
            </span>
          </div>
          <button
            type="button"
            className="collapse-btn"
            onClick={onToggleCollapse}
            aria-label={collapsed ? "باز کردن سایدبار" : "جمع کردن سایدبار"}
            title={collapsed ? "باز کردن سایدبار" : "جمع کردن سایدبار"}
          >
            <Icon name="panelLeft" size={18} />
            <span className="nav-label">جمع کردن</span>
          </button>
        </div>
      </aside>
    </>
  );
}

function useOutsideClose(open: boolean, refs: { current: HTMLElement | null }[], close: () => void) {
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (refs.every((ref) => ref.current && !ref.current.contains(target))) close();
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
}

export function Header({
  page,
  id,
  theme,
  onToggleTheme,
  onOpenSidebar,
}: {
  page: string;
  id?: string;
  theme: Theme;
  onToggleTheme: () => void;
  onOpenSidebar: () => void;
}) {
  const { state, signOut } = useStore();
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);
  useOutsideClose(notifOpen || profileOpen, [notifRef, profileRef], () => {
    setNotifOpen(false);
    setProfileOpen(false);
  });
  useEffect(() => {
    setNotifOpen(false);
    setProfileOpen(false);
  }, [page, id]);

  const alerts = state.events
    .filter((event) => event.severity !== "info")
    .slice(0, 4);

  const healthSummary = state.health.some((service) => service.status === "down")
    ? { tone: "bad" as const, label: "سامانه با اختلال" }
    : state.health.some((service) => service.status === "degraded")
      ? { tone: "warn" as const, label: "نیازمند بررسی" }
      : { tone: "ok" as const, label: copy.systemHealthy };

  const detailLabel =
    id && page === "members"
      ? state.members.find((member) => member.id === id)?.name
      : id && page === "conversations"
        ? state.conversations.find((conversation) => conversation.id === id)?.title
        : undefined;

  const title = pageTitles[page as PageKey] ?? "صفحه";

  return (
    <header className="topbar">
      <div className="topbar-start">
        <IconButton label="باز کردن منو" icon="menu" className="topbar-menu" onClick={onOpenSidebar} />
        <nav className="breadcrumb" aria-label="مسیر صفحه">
          <a href={routeHref("/dashboard")}>
            <Icon name="home" size={15} />
            <span>داشبورد</span>
          </a>
          {page !== "dashboard" ? (
            <>
              <Icon name="chevronLeft" size={14} className="breadcrumb-sep" />
              <a href={routeHref(`/${page}`)}>{title}</a>
            </>
          ) : null}
          {detailLabel ? (
            <>
              <Icon name="chevronLeft" size={14} className="breadcrumb-sep" />
              <span className="breadcrumb-current">{detailLabel}</span>
            </>
          ) : null}
        </nav>
      </div>

      <div className="topbar-actions">
        <a className={`health-pill health-${healthSummary.tone}`} href={routeHref("/monitoring")}>
          <span className="dot" />
          <span>{healthSummary.label}</span>
        </a>

        <div className="popover-anchor" ref={notifRef}>
          <IconButton
            label={`${copy.notifications}${alerts.length ? ` (${alerts.length})` : ""}`}
            icon="bell"
            className={notifOpen ? "is-active" : ""}
            onClick={() => {
              setNotifOpen((open) => !open);
              setProfileOpen(false);
            }}
            aria-expanded={notifOpen}
          />
          {alerts.length > 0 ? <span className="notification-dot" aria-hidden="true" /> : null}
          {notifOpen ? (
            <div className="popover popover-wide" role="menu" aria-label={copy.notifications}>
              <div className="popover-header">
                <strong>{copy.notifications}</strong>
                <a href={routeHref("/logs")} className="link-inline">
                  همه رویدادها
                </a>
              </div>
              {alerts.length === 0 ? (
                <p className="popover-empty">{copy.noNotifications}</p>
              ) : (
                <ul className="notification-list">
                  {alerts.map((event) => (
                    <li key={event.id}>
                      <span className={`event-dot severity-${event.severity}`} />
                      <div>
                        <p className="notification-title">
                          {eventTypeLabels[event.type] ?? event.type}
                        </p>
                        <p className="muted small">{event.detail}</p>
                        <span className="muted tiny">{timeAgo(event.at)}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </div>

        <IconButton
          label={theme === "dark" ? "پوسته روشن" : "پوسته تاریک"}
          icon={theme === "dark" ? "sun" : "moon"}
          onClick={onToggleTheme}
        />

        <div className="popover-anchor" ref={profileRef}>
          <button
            type="button"
            className="profile-trigger"
            aria-label="منوی پروفایل مدیر"
            aria-expanded={profileOpen}
            onClick={() => {
              setProfileOpen((open) => !open);
              setNotifOpen(false);
            }}
          >
            <Avatar name={state.admin.name} hue={160} size={34} />
            <span className="profile-trigger-text">
              <strong>{state.admin.name}</strong>
              <small>{copy.managerRole}</small>
            </span>
            <Icon name="chevronDown" size={15} />
          </button>
          {profileOpen ? (
            <div className="popover" role="menu" aria-label="منوی پروفایل">
              <div className="popover-identity">
                <Avatar name={state.admin.name} hue={160} size={40} />
                <div>
                  <strong>{state.admin.name}</strong>
                  <p className="muted small">{state.admin.email}</p>
                  <p className="muted tiny">
                    آخرین ورود: {formatDateTime(state.admin.lastLogin)}
                  </p>
                </div>
              </div>
              <a className="popover-item" href={routeHref("/profile")} role="menuitem">
                <Icon name="user" size={16} />
                {copy.profile}
              </a>
              <a className="popover-item" href={routeHref("/security")} role="menuitem">
                <Icon name="shield" size={16} />
                {copy.securityLink}
              </a>
              <button
                type="button"
                className="popover-item"
                role="menuitem"
                disabled={signingOut}
                onClick={() => {
                  setProfileOpen(false);
                  setSigningOut(true);
                  void signOut().finally(() => setSigningOut(false));
                }}
              >
                <Icon name="logout" size={16} />
                {signingOut ? "در حال خروج…" : "خروج از حساب"}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}

export function HealthBadge({ status }: { status: keyof typeof healthStatusLabels }) {
  const tone = status === "healthy" ? "ok" : status === "degraded" ? "warn" : "bad";
  return (
    <Badge tone={tone} dot>
      {healthStatusLabels[status]}
    </Badge>
  );
}
