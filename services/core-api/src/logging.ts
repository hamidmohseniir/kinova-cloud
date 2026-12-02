export type LogLevel = "info" | "warn" | "error";

export interface LogFields {
  event: string;
  [key: string]: string | number | boolean | undefined;
}

/**
 * Structured JSON logging. Callers pass only safe, explicit fields; request
 * headers, authorization values, bodies, and message contents are never logged.
 */
export function log(level: LogLevel, fields: LogFields): void {
  const entry = {
    time: new Date().toISOString(),
    level,
    ...fields,
  };
  const line = JSON.stringify(entry);
  if (level === "error") {
    console.error(line);
  } else {
    console.log(line);
  }
}

export function logRequest(method: string, path: string, status: number): void {
  log(status >= 500 ? "error" : "info", { event: "http_request", method, path, status });
}
