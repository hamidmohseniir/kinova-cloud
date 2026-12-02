export interface RouteState {
  page: string;
  id?: string;
  path: string;
}

const KNOWN_PAGES = new Set([
  "dashboard",
  "members",
  "devices",
  "conversations",
  "files",
  "providers",
  "backup",
  "settings",
  "monitoring",
  "logs",
  "security",
  "profile",
]);

export function parseRoute(hash: string): RouteState {
  const raw = hash.replace(/^#/, "").replace(/^\/+/, "");
  const segments = raw.split("/").filter(Boolean);
  const first = segments[0] ?? "dashboard";
  if (!KNOWN_PAGES.has(first)) {
    return { page: "notfound", path: `/${segments.join("/")}` };
  }
  const id = segments[1];
  return {
    page: first,
    ...(id ? { id } : {}),
    path: `/${segments.join("/")}`,
  };
}

export function routeHref(path: string): string {
  return `#${path.startsWith("/") ? path : `/${path}`}`;
}

export function navigate(path: string): void {
  window.location.hash = routeHref(path);
}

export function currentRoute(): RouteState {
  return parseRoute(window.location.hash);
}
