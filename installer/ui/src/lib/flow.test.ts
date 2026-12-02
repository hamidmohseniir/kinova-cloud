import { describe, expect, it } from "vitest";
import {
  canApplyPlan,
  isDeployConfirmation,
  nextStep,
  planHeadline,
  previousStep,
  progressPercent,
  STEP_IDS,
  stepIndex,
} from "./flow";

describe("flow", () => {
  it("walks forward and backward through the steps", () => {
    expect(stepIndex("environment")).toBe(0);
    expect(nextStep("environment")).toBe("cloudflare");
    expect(nextStep("result")).toBe("result");
    expect(previousStep("environment")).toBe("environment");
    expect(previousStep("review")).toBe("administrator");
  });

  it("computes progress percentages", () => {
    expect(progressPercent(STEP_IDS[0]!)).toBe(17);
    expect(progressPercent("result")).toBe(100);
  });

  it("accepts only the exact deployment confirmation", () => {
    expect(isDeployConfirmation("DEPLOY")).toBe(true);
    expect(isDeployConfirmation("  DEPLOY  ")).toBe(true);
    expect(isDeployConfirmation("deploy")).toBe(false);
    expect(isDeployConfirmation("DEPLOY NOW")).toBe(false);
  });

  it("summarizes plans", () => {
    const plan = {
      blocked: false,
      requiresConfirmation: false,
      summary: { create: 2, update: 1, reuse: 0, skip: 0, blocked: 0 },
      actions: [{ action: "create" }, { action: "create" }, { action: "update" }],
    };
    expect(planHeadline(plan)).toBe("2 create · 1 update · 0 reuse · 0 skip · 0 blocked");
    expect(canApplyPlan(plan)).toBe(true);
    expect(canApplyPlan({ ...plan, blocked: true })).toBe(false);
    expect(canApplyPlan(null)).toBe(false);
  });
});
