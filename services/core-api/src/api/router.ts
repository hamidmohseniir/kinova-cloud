import type { CoreApiEnv } from "../version.js";
import { ApiError } from "./http.js";

export interface RouteContext {
  request: Request;
  env: CoreApiEnv;
  url: URL;
  params: Record<string, string>;
  now: () => Date;
}

export type RouteHandler = (context: RouteContext) => Promise<Response> | Response;

interface Route {
  method: string;
  segments: string[];
  handler: RouteHandler;
}

export class Router {
  readonly #routes: Route[] = [];

  add(method: string, pattern: string, handler: RouteHandler): this {
    this.#routes.push({
      method,
      segments: pattern.split("/").filter(Boolean),
      handler,
    });
    return this;
  }

  match(method: string, pathname: string): { handler: RouteHandler; params: Record<string, string> } | {
    allow: string[];
  } | null {
    const pathSegments = pathname.split("/").filter(Boolean);
    const allowed: string[] = [];
    for (const route of this.#routes) {
      const params = matchSegments(route.segments, pathSegments);
      if (!params) continue;
      if (route.method !== method) {
        allowed.push(route.method);
        continue;
      }
      return { handler: route.handler, params };
    }
    return allowed.length > 0 ? { allow: [...new Set(allowed)] } : null;
  }
}

function matchSegments(pattern: string[], path: string[]): Record<string, string> | null {
  if (pattern.length !== path.length) return null;
  const params: Record<string, string> = {};
  for (let index = 0; index < pattern.length; index += 1) {
    const expected = pattern[index]!;
    const actual = path[index]!;
    if (expected.startsWith(":")) {
      try {
        params[expected.slice(1)] = decodeURIComponent(actual);
      } catch {
        throw new ApiError(400, "invalid_path", "The request path is malformed.");
      }
      continue;
    }
    if (expected !== actual) return null;
  }
  return params;
}
