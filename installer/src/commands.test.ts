import { afterEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  formatPlan,
  preferredAccountIdFromEnv,
  probeKinovaInstaller,
  runCli,
  type CliRuntime,
} from "./commands.js";
import { planDeployment, emptyObservedState } from "@kinova/manifest";
import { loadManifest } from "./manifest-loader.js";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

const directories: string[] = [];

async function tempRoot(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "kinova-cli-"));
  directories.push(directory);
  return directory;
}

async function tempRootWithUi(): Promise<string> {
  const root = await tempRoot();
  const uiDir = join(root, "installer", "ui", "dist");
  await mkdir(uiDir, { recursive: true });
  await writeFile(join(uiDir, "index.html"), "<!doctype html><title>Kinova</title>", "utf8");
  return root;
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

function runtimeFor(
  root: string,
  overrides: Partial<CliRuntime> = {},
): { runtime: CliRuntime; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  const runtime: CliRuntime = {
    root,
    stateRoot: root,
    manifestPath: join(repoRoot, "deploy", "manifest.json"),
    installerVersion: "0.1.0",
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    env: {},
    openBrowser: () => undefined,
    startServer: async () => {
      throw new Error("startServer should not be called in these tests");
    },
    probeInstaller: async () => false,
    waitForShutdown: async () => undefined,
    ...overrides,
  };
  return { runtime, out, err };
}

describe("CLI", () => {
  it("prints help and exits successfully", async () => {
    const { runtime, out } = runtimeFor(repoRoot);
    const code = await runCli(["--help"], runtime);
    expect(code).toBe(0);
    expect(out.join("\n")).toContain("Kinova bootstrap installer");
    expect(out.join("\n")).toContain("npx kinova-cloud install");
  });

  it("rejects unknown commands with exit code 2", async () => {
    const { runtime, err } = runtimeFor(repoRoot);
    const code = await runCli(["frobnicate"], runtime);
    expect(code).toBe(2);
    expect(err.join("\n")).toContain("Unknown command");
  });

  it("rejects tokens on the command line with and without a command", async () => {
    const withCommand = runtimeFor(repoRoot);
    expect(await runCli(["plan", "--token", "cf_should_not_be_here"], withCommand.runtime)).toBe(2);
    expect(withCommand.err.join("\n")).toContain("Do not pass API tokens");

    const withoutCommand = runtimeFor(repoRoot);
    expect(await runCli(["--token", "cf_should_not_be_here"], withoutCommand.runtime)).toBe(2);
    expect(withoutCommand.err.join("\n")).toContain("Do not pass API tokens");
    expect(withoutCommand.out).toHaveLength(0);
  });

  it("prints the installed version for --version and -v", async () => {
    for (const argv of [["--version"], ["-v"], ["install", "--version"]]) {
      const { runtime, out } = runtimeFor(repoRoot, { installerVersion: "9.8.7" });
      const code = await runCli(argv, runtime);
      expect(code).toBe(0);
      expect(out).toEqual(["9.8.7"]);
    }
  });

  it("rejects unknown options and missing option values", async () => {
    const unknown = runtimeFor(repoRoot);
    expect(await runCli(["--bogus"], unknown.runtime)).toBe(2);
    expect(unknown.err.join("\n")).toContain('Unknown option "--bogus"');

    const missing = runtimeFor(repoRoot);
    expect(await runCli(["plan", "--env"], missing.runtime)).toBe(2);
    expect(missing.err.join("\n")).toContain('Option "--env" requires a value.');

    const unexpected = runtimeFor(repoRoot);
    expect(await runCli(["doctor", "extra"], unexpected.runtime)).toBe(2);
    expect(unexpected.err.join("\n")).toContain('Unexpected argument "extra"');
  });

  it("validates the checked-in manifest", async () => {
    const { runtime, out } = runtimeFor(repoRoot);
    const code = await runCli(["validate"], runtime);
    expect(code).toBe(0);
    expect(out.join("\n")).toContain("valid");
  });

  it("plans against empty observed state without Cloudflare credentials", async () => {
    const { runtime, out } = runtimeFor(repoRoot);
    const code = await runCli(["plan", "--env", "development"], runtime);
    expect(code).toBe(0);
    const text = out.join("\n");
    expect(text).toContain("Deployment plan");
    expect(text).toContain("core-api");
  });

  it("rejects an unknown environment", async () => {
    const { runtime, err } = runtimeFor(repoRoot);
    const code = await runCli(["plan", "--env", "moon"], runtime);
    expect(code).toBe(2);
    expect(err.join("\n")).toContain("Unknown environment");
  });

  it("reports a missing deployment record", async () => {
    const root = await tempRoot();
    const { runtime, err } = runtimeFor(root);
    const code = await runCli(["status"], runtime);
    expect(code).toBe(1);
    expect(err.join("\n")).toContain("No deployment");
  });

  it("refuses to start the installer when the UI is not built", async () => {
    const root = await tempRoot();
    const { runtime, err } = runtimeFor(root);
    const code = await runCli(["install"], runtime);
    expect(code).toBe(1);
    expect(err.join("\n")).toContain("not built");
  });

  it("detects an existing installer before starting a duplicate session", async () => {
    const root = await tempRootWithUi();
    let started = false;
    const { runtime, err } = runtimeFor(root, {
      probeInstaller: async () => true,
      startServer: async () => {
        started = true;
        throw new Error("should not start");
      },
    });
    const code = await runCli(["install"], runtime);
    expect(code).toBe(1);
    expect(started).toBe(false);
    expect(err.join("\n")).toContain("already appears to be running");
  });

  it("reports a port conflict clearly", async () => {
    const root = await tempRootWithUi();
    const { runtime, err } = runtimeFor(root, {
      startServer: async () => {
        const error = new Error("listen EADDRINUSE") as NodeJS.ErrnoException;
        error.code = "EADDRINUSE";
        throw error;
      },
    });
    const code = await runCli(["install"], runtime);
    expect(code).toBe(1);
    expect(err.join("\n")).toContain("already in use");
  });

  it("starts the packaged installer, opens the browser, and closes cleanly", async () => {
    const root = await tempRootWithUi();
    let closed = false;
    let opened: string | undefined;
    let launched: Parameters<CliRuntime["startServer"]>[0] | undefined;
    const { runtime, out } = runtimeFor(root, {
      installerVersion: "9.8.7",
      startServer: async (options) => {
        launched = options;
        return {
          url: "http://127.0.0.1:4317",
          port: 4317,
          close: async () => {
            closed = true;
          },
        };
      },
      openBrowser: (url) => {
        opened = url;
      },
    });

    const code = await runCli(["install"], runtime);
    expect(code).toBe(0);
    expect(launched).toMatchObject({
      repoRoot: root,
      stateRoot: root,
      installerVersion: "9.8.7",
      port: 4317,
    });
    expect(opened).toBe("http://127.0.0.1:4317");
    expect(closed).toBe(true);
    expect(out.join("\n")).toContain("running at http://127.0.0.1:4317");
  });
});

describe("preferredAccountIdFromEnv", () => {
  it("reads and trims the supported account variable", () => {
    expect(preferredAccountIdFromEnv({ KINOVA_CLOUDFLARE_ACCOUNT_ID: "  acc-1  " })).toBe("acc-1");
    expect(preferredAccountIdFromEnv({ KINOVA_CLOUDFLARE_ACCOUNT_ID: "   " })).toBeUndefined();
    expect(preferredAccountIdFromEnv({})).toBeUndefined();
  });
});

describe("probeKinovaInstaller", () => {
  it("recognizes a live setup endpoint and ignores unrelated responses", async () => {
    const server = createServer((request, response) => {
      if (request.url === "/api/session") {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ installerVersion: "0.1.0" }));
      } else {
        response.statusCode = 404;
        response.end();
      }
    });
    await new Promise<void>((resolvePromise) => server.listen(0, "127.0.0.1", resolvePromise));
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    try {
      expect(port).toBeGreaterThan(0);
      expect(await probeKinovaInstaller(port)).toBe(true);
    } finally {
      await new Promise<void>((resolvePromise) => server.close(() => resolvePromise()));
    }
  });
});

describe("formatPlan", () => {
  it("renders deterministic plan actions in phase order", async () => {
    const loaded = await loadManifest(join(repoRoot, "deploy", "manifest.json"));
    expect(loaded.manifest).toBeDefined();
    const plan = planDeployment(loaded.manifest!, "development", emptyObservedState());
    const lines = formatPlan(plan);
    const text = lines.join("\n");
    expect(text.indexOf("database core-db")).toBeLessThan(text.indexOf("bucket media"));
    expect(text.indexOf("bucket media")).toBeLessThan(text.indexOf("worker core-api"));
    expect(text).toContain(
      "Summary: 2 create, 0 update, 0 reuse, 0 skip, 1 provided, 0 blocked, 0 destructive.",
    );
    expect(text).toContain(
      "Google Drive is the storage provider; no R2 bucket is required for this component.",
    );
  });
});
