import type { HealthCheck } from "@kinova/manifest";

export interface HealthCheckResult {
  component: string;
  path: string;
  expectedStatus: number;
  status: number | null;
  ok: boolean;
  error?: string;
}

export type HealthFetch = (input: string, init?: RequestInit) => Promise<Response>;

export async function runHealthChecks(
  baseUrl: string | undefined,
  checks: HealthCheck[],
  fetchImpl: HealthFetch = fetch,
  timeoutMs = 10_000,
): Promise<HealthCheckResult[]> {
  const invalid = (error: string): HealthCheckResult[] =>
    checks.map((check) => ({
      component: check.component,
      path: check.path,
      expectedStatus: check.expectStatus,
      status: null,
      ok: false,
      error,
    }));

  if (!baseUrl) {
    return invalid("No deployed worker URL was reported, so health checks could not run.");
  }

  let base: URL;
  try {
    base = new URL(baseUrl);
    if (base.protocol !== "https:" && base.protocol !== "http:") throw new Error("protocol");
  } catch {
    return invalid("The deployed worker URL is not a valid http(s) URL.");
  }

  const results: HealthCheckResult[] = [];
  for (const check of checks) {
    const target = new URL(check.path, base).toString();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(target, {
        method: "GET",
        headers: { accept: "application/json" },
        signal: controller.signal,
      });
      results.push({
        component: check.component,
        path: check.path,
        expectedStatus: check.expectStatus,
        status: response.status,
        ok: response.status === check.expectStatus,
        ...(response.status === check.expectStatus
          ? {}
          : { error: `Expected HTTP ${check.expectStatus}.` }),
      });
    } catch (error) {
      const aborted = error instanceof Error && error.name === "AbortError";
      results.push({
        component: check.component,
        path: check.path,
        expectedStatus: check.expectStatus,
        status: null,
        ok: false,
        error: aborted ? "Health check timed out." : "Health check request failed.",
      });
    } finally {
      clearTimeout(timer);
    }
  }
  return results;
}
