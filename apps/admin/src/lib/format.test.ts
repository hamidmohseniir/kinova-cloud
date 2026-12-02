import { describe, expect, it } from "vitest";
import {
  formatBytes,
  formatCountdown,
  formatDuration,
  formatNumber,
  initials,
  timeAgo,
} from "./format";

describe("formatNumber", () => {
  it("uses Persian digits and grouping", () => {
    expect(formatNumber(0)).toBe("۰");
    expect(formatNumber(1200)).toBe("۱٬۲۰۰");
  });
});

describe("formatBytes", () => {
  it("formats zero and known units", () => {
    expect(formatBytes(0)).toBe("۰ بایت");
    expect(formatBytes(1024)).toBe("۱ کیلوبایت");
    expect(formatBytes(2.21 * 1024 ** 3)).toContain("گیگابایت");
  });

  it("guards against invalid values", () => {
    expect(formatBytes(Number.NaN)).toBe("۰ بایت");
  });
});

describe("formatDuration", () => {
  it("formats seconds and minutes", () => {
    expect(formatDuration(45)).toBe("۴۵ ثانیه");
    expect(formatDuration(125)).toBe("۲ دقیقه و ۵ ثانیه");
    expect(formatDuration(600)).toBe("۱۰ دقیقه");
  });
});

describe("formatCountdown", () => {
  it("reports expired windows", () => {
    expect(formatCountdown("2024-01-01T00:00:00.000Z", new Date("2024-01-02T00:00:00.000Z").getTime())).toBe(
      "منقضی شده",
    );
  });
});

describe("timeAgo", () => {
  it("uses the supplied clock", () => {
    const now = new Date("2026-01-01T12:00:00.000Z").getTime();
    expect(timeAgo("2026-01-01T11:55:00.000Z", now)).toBe("۵ دقیقه پیش");
    expect(timeAgo("2025-12-31T12:00:00.000Z", now)).toBe("۱ روز پیش");
  });
});

describe("initials", () => {
  it("takes the first letters of first and last name", () => {
    expect(initials("حمید محمدی")).toBe("حم");
    expect(initials("کینووا")).toBe("ک");
  });
});
