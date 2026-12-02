import { describe, expect, it } from "vitest";
import { evaluateUpdate } from "./compatibility.js";
import type { ReleaseInfo } from "./contracts.js";

const release = (overrides: Partial<ReleaseInfo> = {}): ReleaseInfo => ({
  product: "kinova",
  version: "0.2.0",
  channel: "stable",
  releasedAt: "2026-11-01T00:00:00Z",
  releaseUrl: "https://github.com/hamidmohseniir/kinova-cloud/releases/tag/v0.2.0",
  notes: "notes",
  required: false,
  ...overrides,
});

describe("evaluateUpdate", () => {
  it("reports up-to-date and no-release states", () => {
    expect(evaluateUpdate("0.2.0", release()).status).toBe("up-to-date");
    expect(evaluateUpdate("0.1.0", null).status).toBe("up-to-date");
  });

  it("reports update-available", () => {
    const result = evaluateUpdate("0.1.0", release());
    expect(result.status).toBe("update-available");
    expect(result.required).toBe(false);
  });

  it("reports update-required", () => {
    const result = evaluateUpdate("0.1.0", release({ required: true }));
    expect(result.status).toBe("update-required");
    expect(result.required).toBe(true);
  });

  it("blocks updates below the minimum supported version", () => {
    const result = evaluateUpdate("0.1.0", release({ minimumServerVersion: "0.2.0" }));
    expect(result.status).toBe("blocked");
    expect(result.reasons[0]).toContain("below the minimum supported");
  });

  it("blocks when installed is ahead of the latest release", () => {
    const result = evaluateUpdate("0.3.0", release());
    expect(result.status).toBe("blocked");
    expect(result.reasons[0]).toContain("newer than");
  });
});
