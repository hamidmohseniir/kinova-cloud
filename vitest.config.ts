import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@kinova/manifest": r("./packages/manifest/src/index.ts"),
      "@kinova/cloudflare": r("./packages/cloudflare/src/index.ts"),
      "@kinova/update": r("./packages/update/src/index.ts"),
    },
  },
  test: {
    environment: "node",
    include: [
      "packages/**/src/**/*.test.ts",
      "services/**/src/**/*.test.ts",
      "installer/src/**/*.test.ts",
      "installer/ui/src/**/*.test.ts",
      "apps/**/src/**/*.test.ts",
    ],
    testTimeout: 15_000,
    hookTimeout: 15_000,
  },
});
