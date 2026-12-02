import { afterEach, describe, expect, it, vi } from "vitest";
import {
  copy,
  directionOf,
  LANGUAGE_STORAGE_KEY,
  persistLanguage,
  planActionReason,
  planHeadline,
  resolveLanguage,
  updateReason,
  type PlanLike,
} from "./i18n";

const plan: PlanLike = {
  environment: "production",
  observedSource: "cloudflare",
  actions: [
    {
      id: "core-api",
      type: "worker",
      action: "update",
      destructive: false,
      implemented: true,
      resourceName: "core-api",
      reason: "Worker will be updated to version 1.4.0.",
    },
    {
      id: "media",
      type: "bucket",
      action: "create",
      destructive: false,
      implemented: true,
      resourceName: "kinova-media",
      reason: "Private bucket will be created.",
    },
  ],
  summary: { create: 1, update: 1, reuse: 0, skip: 0, provided: 0, blocked: 0 },
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("language resolution", () => {
  it("prefers a stored valid language", () => {
    expect(resolveLanguage("fa", "en-US")).toBe("fa");
    expect(resolveLanguage("en", "fa-IR")).toBe("en");
  });

  it("falls back to the browser language", () => {
    expect(resolveLanguage(null, "fa-IR")).toBe("fa");
    expect(resolveLanguage("de", "fa")).toBe("fa");
    expect(resolveLanguage(undefined, "en-GB")).toBe("en");
    expect(resolveLanguage(null, undefined)).toBe("en");
  });

  it("maps languages to text direction", () => {
    expect(directionOf("fa")).toBe("rtl");
    expect(directionOf("en")).toBe("ltr");
  });

  it("persists only the language preference key", () => {
    const setItem = vi.fn();
    vi.stubGlobal("window", { localStorage: { setItem } });
    persistLanguage("fa");
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(setItem).toHaveBeenCalledWith(LANGUAGE_STORAGE_KEY, "fa");
  });
});

describe("localized plan copy", () => {
  it("summarizes plans in both languages", () => {
    expect(planHeadline(plan, "en")).toBe(
      "1 create · 1 update · 0 reuse · 0 skip · 0 provided · 0 blocked",
    );
    expect(planHeadline(plan, "fa")).toBe(
      "1 ایجاد · 1 به‌روزرسانی · 0 استفاده مجدد · 0 رد · 0 تأمین‌شده · 0 مسدود",
    );
  });

  it("translates plan reasons without leaking English in Persian", () => {
    expect(planActionReason(plan.actions[0]!, "en")).toBe(
      "Worker will be updated to version 1.4.0.",
    );
    const persian = planActionReason(plan.actions[0]!, "fa");
    expect(persian).toContain("1.4.0");
    expect(persian).not.toContain("Worker will be updated");
    expect(planActionReason(plan.actions[1]!, "fa")).toBe("سبد ذخیره‌سازی خصوصی ساخته می‌شود.");
  });

  it("explains provider-covered media actions in both languages", () => {
    const action = { ...plan.actions[1]!, action: "provided" };
    expect(planActionReason(action, "en")).toContain("Google Drive");
    expect(planActionReason(action, "fa")).toContain("Google Drive");
  });

  it("labels provider-covered results separately from rejected ones", () => {
    expect(copy.en.result.appliedStatuses.provided).toBe("provided");
    expect(copy.fa.result.appliedStatuses.provided).toBe("تأمین‌شده");
    expect(copy.fa.result.appliedStatuses.skipped).toBe("رد شد");
  });

  it("translates update reasons", () => {
    expect(updateReason("Version 1.5.0 is available.", "en")).toBe(
      "Version 1.5.0 is available.",
    );
    expect(updateReason("Version 1.5.0 is available.", "fa")).toBe(
      "نسخه 1.5.0 در دسترس است.",
    );
    expect(
      updateReason("Installed version 1.0.0 is below the minimum supported version 1.2.0 required for this update.", "fa"),
    ).toContain("1.0.0");
  });
});

describe("bilingual coverage", () => {
  it("translates every step and the help entry point", () => {
    const ids = ["environment", "cloudflare", "administrator", "review", "deploy", "result"] as const;
    for (const id of ids) {
      const step = copy.fa.steps[id];
      expect(step.title.length).toBeGreaterThan(0);
      expect(step.summary.length).toBeGreaterThan(0);
      expect(step.title).not.toBe(copy.en.steps[id].title);
    }
    expect(copy.fa.common.help).not.toBe(copy.en.common.help);
  });

  it("localizes credential statuses", () => {
    expect(copy.fa.cloudflare.credentialStatuses.invalid).toBe("نامعتبر");
    expect(copy.fa.cloudflare.credentialStatuses.active).not.toBe(
      copy.en.cloudflare.credentialStatuses.active,
    );
  });

  it("distinguishes Global API Key from API Token without claiming interchangeability", () => {
    expect(copy.fa.help.globalKeyTitle).not.toBe(copy.fa.help.tokenTitle);
    expect(copy.fa.help.distinction.length).toBeGreaterThan(0);
    expect(copy.en.help.distinction.toLowerCase()).toContain("not interchangeable");
  });
});
