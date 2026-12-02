import { describe, expect, it } from "vitest";
import {
  compareVersions,
  isAtLeast,
  isValidVersion,
  isWithinRange,
  maxVersion,
  parseVersion,
} from "./semver.js";

describe("semver", () => {
  it("parses versions and prereleases", () => {
    expect(parseVersion("1.2.3")).toMatchObject({ major: 1, minor: 2, patch: 3 });
    expect(parseVersion("1.2.3-beta.4")?.prerelease).toEqual(["beta", 4]);
    expect(parseVersion("not-a-version")).toBeNull();
    expect(isValidVersion("0.1.0")).toBe(true);
    expect(isValidVersion("01.0.0")).toBe(false);
  });

  it("orders stable and prerelease versions", () => {
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(compareVersions("1.0.1", "1.0.0")).toBe(1);
    expect(compareVersions("1.0.0", "1.0.1")).toBe(-1);
    expect(compareVersions("2.0.0", "1.9.9")).toBe(1);
    expect(compareVersions("1.0.0-beta", "1.0.0")).toBe(-1);
    expect(compareVersions("1.0.0-alpha", "1.0.0-beta")).toBe(-1);
    expect(compareVersions("1.0.0-beta.2", "1.0.0-beta.10")).toBe(-1);
    expect(compareVersions("1.0.0-beta.1", "1.0.0-beta")).toBe(1);
  });

  it("throws on invalid versions", () => {
    expect(() => compareVersions("1.0", "1.0.0")).toThrow(/Invalid version/);
  });

  it("supports range and maximum helpers", () => {
    expect(isAtLeast("1.2.0", "1.2.0")).toBe(true);
    expect(isAtLeast("1.1.9", "1.2.0")).toBe(false);
    expect(isWithinRange("1.5.0", "1.0.0", "2.0.0")).toBe(true);
    expect(isWithinRange("2.0.0", "1.0.0", "2.0.0")).toBe(false);
    expect(maxVersion(["1.0.0", "1.2.0", "nope", "1.1.9"])).toBe("1.2.0");
    expect(maxVersion(["nope"])).toBeNull();
  });
});
