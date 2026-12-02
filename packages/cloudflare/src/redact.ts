const BEARER_RE = /Bearer\s+[A-Za-z0-9._~+/=-]+/gi;
const LONG_TOKEN_RE = /\b[A-Za-z0-9_-]{40,}\b/g;

/**
 * Removes the known secret value and bearer-style tokens from text that may be
 * logged, returned over the local setup API, or shown in diagnostics.
 */
export function redactSecret(text: string, secret?: string): string {
  let output = text;
  if (secret && secret.length >= 8) {
    output = output.split(secret).join("[REDACTED]");
  }
  output = output.replace(BEARER_RE, "Bearer [REDACTED]");
  output = output.replace(LONG_TOKEN_RE, (match) => (match.startsWith("kinova") ? match : "[REDACTED]"));
  return output;
}

export function redactError(error: unknown, secret?: string): string {
  const message = error instanceof Error ? error.message : String(error);
  return redactSecret(message, secret);
}
