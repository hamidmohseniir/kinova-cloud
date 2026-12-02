import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Resolves the package root from a module URL inside installer/src or installer/dist. */
export function repoRootFromModuleUrl(moduleUrl: string): string {
  return resolve(dirname(fileURLToPath(moduleUrl)), "..", "..");
}

export function repoRoot(): string {
  return repoRootFromModuleUrl(import.meta.url);
}

export function uiBuildDir(root: string): string {
  return join(root, "installer", "ui", "dist");
}

export function stateDir(root: string): string {
  return join(root, ".kinova");
}

export function readPackageVersion(root: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    if (!parsed || typeof parsed !== "object") return undefined;
    const version = (parsed as { version?: unknown }).version;
    return typeof version === "string" && version.length > 0 ? version : undefined;
  } catch {
    return undefined;
  }
}
