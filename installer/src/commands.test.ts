import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { formatPlan, runCli, type CliRuntime } from "./commands.js";
import { planDeployment, emptyObservedState } from "@kinova/manifest";
import { loadManifest } from "./manifest-loader.js";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

const directories: string[] = [];

async function tempRoot(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "kinova-cli-"));
  directories.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

function runtimeFor(root: string): { runtime: CliRuntime; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    runtime: {
      root,
      manifestPath: join(repoRoot, "deploy", "manifest.json"),
      installerVersion: "0.1.0",
      out: (line) => out.push(line),
      err: (line) => err.push(line),
      env: {},
      openBrowser: () => undefined,
      startServer: async () => {
        throw new Error("startServer should not be called in these tests");
      },
      waitForShutdown: async () => undefined,
    },
  };
}

describe("CLI", () => {
  it("prints help and exits successfully", async () => {
    const { runtime, out } = runtimeFor(repoRoot);
    const code = await runCli(["--help"], runtime);
    expect(code).toBe(0);
    expect(out.join("\n")).toContain("Kinova bootstrap installer");
  });

  it("rejects unknown commands with exit code 2", async () => {
    const { runtime, err } = runtimeFor(repoRoot);
    const code = await runCli(["frobnicate"], runtime);
    expect(code).toBe(2);
    expect(err.join("\n")).toContain("Unknown command");
  });

  it("rejects tokens on the command line", async () => {
    const { runtime, err } = runtimeFor(repoRoot);
    const code = await runCli(["plan", "--token", "cf_should_not_be_here"], runtime);
    expect(code).toBe(2);
    expect(err.join("\n")).toContain("Do not pass API tokens");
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
    expect(text).toContain("Summary: 3 create, 0 update, 0 reuse, 0 skip, 0 blocked, 0 destructive.");
  });
});
