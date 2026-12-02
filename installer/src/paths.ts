import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Resolves the repository root from a module URL inside installer/src or installer/dist. */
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
