#!/usr/bin/env node
// Bundles the compiled installer CLI with its internal workspace packages so the
// published package does not depend on private @kinova/* packages or symlinks.

import { build } from "esbuild";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

await build({
  entryPoints: [join(root, "installer", "dist", "commands.js")],
  outfile: join(root, "installer", "dist", "cli.js"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  sourcemap: false,
  legalComments: "none",
  logLevel: "info",
  banner: { js: "// Generated CLI bundle. Built by scripts/build-cli.mjs." },
});
