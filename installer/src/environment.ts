import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { isAtLeast } from "@kinova/update";

export interface EnvironmentCheck {
  id: string;
  label: string;
  ok: boolean;
  required: boolean;
  detail: string;
}

function detectNpmVersion(): string | null {
  try {
    const version = execSync("npm --version", {
      encoding: "utf8",
      timeout: 10_000,
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return /^\d+\.\d+\.\d+$/.test(version) ? version : null;
  } catch {
    return null;
  }
}

export function checkEnvironment(root: string): EnvironmentCheck[] {
  const checks: EnvironmentCheck[] = [];

  const nodeVersion = process.versions.node;
  checks.push({
    id: "node",
    label: "Node.js 24 LTS or newer",
    ok: isAtLeast(nodeVersion, "24.0.0"),
    required: true,
    detail: `Detected Node.js ${nodeVersion}.`,
  });

  const npmVersion = detectNpmVersion();
  checks.push({
    id: "npm",
    label: "npm 11 or newer",
    ok: npmVersion !== null && isAtLeast(npmVersion, "11.0.0"),
    required: true,
    detail: npmVersion ? `Detected npm ${npmVersion}.` : "npm could not be executed.",
  });

  const platformOk = ["win32", "darwin", "linux"].includes(process.platform);
  checks.push({
    id: "platform",
    label: "Supported operating system",
    ok: platformOk,
    required: true,
    detail: `Detected ${process.platform}.`,
  });

  const manifestPath = join(root, "deploy", "manifest.json");
  checks.push({
    id: "manifest",
    label: "Deployment manifest present",
    ok: existsSync(manifestPath),
    required: true,
    detail: manifestPath,
  });

  const workerEntry = join(root, "services", "core-api", "src", "index.ts");
  checks.push({
    id: "worker",
    label: "Core API worker source present",
    ok: existsSync(workerEntry),
    required: true,
    detail: workerEntry,
  });

  const uiIndex = join(root, "installer", "ui", "dist", "index.html");
  const uiBuilt = existsSync(uiIndex);
  checks.push({
    id: "ui",
    label: "Graphical installer UI built",
    ok: uiBuilt,
    required: false,
    detail: uiBuilt ? uiIndex : "Run `npm run build` to build the installer UI.",
  });

  return checks;
}
