import { readFile } from "node:fs/promises";
import { validateManifest, type Manifest, type ValidationIssue } from "@kinova/manifest";

export interface ManifestLoadResult {
  ok: boolean;
  manifest?: Manifest;
  issues: ValidationIssue[];
  readError?: string;
}

export async function loadManifest(path: string): Promise<ManifestLoadResult> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return { ok: false, issues: [], readError: `Cannot read the deployment manifest at ${path}.` };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, issues: [], readError: "The deployment manifest is not valid JSON." };
  }

  const result = validateManifest(raw);
  return {
    ok: result.ok,
    ...(result.manifest ? { manifest: result.manifest } : {}),
    issues: result.issues,
  };
}
