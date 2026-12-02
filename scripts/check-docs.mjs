#!/usr/bin/env node
// Repository validation for the Kinova foundation phase.
// Checks that required files exist and that relative Markdown links resolve.
// This script intentionally has zero dependencies so it can run in CI today.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const REQUIRED_PATHS = [
  "README.md",
  "README.fa.md",
  "CONTRIBUTING.md",
  "SECURITY.md",
  "CHANGELOG.md",
  "LICENSE",
  "AI_DEVELOPMENT_GUIDE.md",
  ".gitignore",
  ".editorconfig",
  ".gitattributes",
  ".npmrc",
  ".nvmrc",
  ".env.example",
  "package.json",
  "docs/en/architecture-overview.md",
  "docs/en/development-roadmap.md",
  "docs/en/installation-overview.md",
  "docs/en/deployment-engine.md",
  "docs/en/updates-and-execution.md",
  "docs/fa/architecture-overview.md",
  "docs/fa/development-roadmap.md",
  "docs/fa/installation-overview.md",
  "docs/fa/deployment-engine.md",
  "docs/fa/updates-and-execution.md",
  "deploy/manifest.json",
  "installer/README.md",
  "installer/package.json",
  "installer/bin/kinova.mjs",
  "installer/src/server.ts",
  "packages/manifest/src/schema.ts",
  "packages/cloudflare/src/index.ts",
  "packages/update/src/index.ts",
  "services/core-api/src/index.ts",
  "services/core-api/wrangler.jsonc",
  "vitest.config.ts",
  "tsconfig.base.json",
  "deploy/README.md",
  "apps/README.md",
  "services/README.md",
  "packages/README.md",
  "scripts/README.md",
  ".github/CODE_OF_CONDUCT.md",
  ".github/ISSUE_TEMPLATE/bug_report.md",
  ".github/PULL_REQUEST_TEMPLATE.md",
  ".github/workflows/validate.yml",
];

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".wrangler",
  ".kinova",
  "dist",
  "build",
  "out",
  "coverage",
]);

const errors = [];

function exists(relPath) {
  try {
    statSync(join(ROOT, relPath));
    return true;
  } catch {
    return false;
  }
}

// 1. Required files.
for (const relPath of REQUIRED_PATHS) {
  if (!exists(relPath)) {
    errors.push(`Missing required file: ${relPath}`);
  }
}

// 2. Collect Markdown files.
function collectMarkdown(dir, acc) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      collectMarkdown(join(dir, entry.name), acc);
    } else if (entry.isFile() && /\.md$/i.test(entry.name)) {
      acc.push(join(dir, entry.name));
    }
  }
  return acc;
}

const markdownFiles = collectMarkdown(ROOT, []);

// 3. Validate relative links, ignoring fenced code blocks.
const LINK_RE = /!?\[[^\]]*\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\s*\)/g;
const EXTERNAL_RE = /^[a-z][a-z0-9+.-]*:/i; // http:, https:, mailto:, tel:, ...

function blankCodeFences(lines) {
  const out = [];
  let fence = null;
  for (const line of lines) {
    const m = line.match(/^\s*(```+|~~~+)/);
    if (m) {
      const marker = m[1][0];
      if (fence === null) fence = marker;
      else if (fence === marker) fence = null;
      out.push("");
      continue;
    }
    out.push(fence === null ? line : "");
  }
  return out;
}

let linkCount = 0;
for (const file of markdownFiles) {
  const relFile = relative(ROOT, file);
  const raw = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  const lines = blankCodeFences(raw.split("\n"));
  lines.forEach((line, index) => {
    let match;
    while ((match = LINK_RE.exec(line)) !== null) {
      let target = match[1].trim();
      if (target.startsWith("<") && target.endsWith(">")) {
        target = target.slice(1, -1);
      }
      if (!target || target.startsWith("#") || EXTERNAL_RE.test(target)) continue;
      if (target.startsWith("//")) continue; // protocol-relative

      const withoutAnchor = target.split("#")[0].split("?")[0];
      if (!withoutAnchor) continue; // anchor-only link

      linkCount += 1;
      const resolved = resolve(dirname(file), decodeURIComponent(withoutAnchor));
      const relTarget = relative(ROOT, resolved);
      if (relTarget.startsWith("..") || relTarget.split(sep)[0] === "..") {
        errors.push(`${relFile}:${index + 1} link points outside the repository: ${target}`);
        continue;
      }
      if (!exists(relTarget)) {
        errors.push(`${relFile}:${index + 1} broken relative link: ${target}`);
      }
    }
  });
}

// 4. Both primary guides must be linked from each other.
for (const pair of [
  ["README.md", "README.fa.md"],
  ["README.fa.md", "README.md"],
]) {
  const [from, to] = pair;
  if (exists(from) && !readFileSync(join(ROOT, from), "utf8").includes(`(${to})`)) {
    errors.push(`${from} must link to ${to}`);
  }
}

// Report.
const fileWord = markdownFiles.length === 1 ? "file" : "files";
if (errors.length > 0) {
  console.error(`Validation failed with ${errors.length} issue(s):\n`);
  for (const message of errors) console.error(`  - ${message}`);
  process.exit(1);
}

console.log(
  `Validation passed: ${REQUIRED_PATHS.length} required paths present, ` +
    `${markdownFiles.length} Markdown ${fileWord} checked, ` +
    `${linkCount} relative links resolved.`,
);
