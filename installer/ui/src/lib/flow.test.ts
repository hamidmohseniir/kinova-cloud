import { describe, expect, it } from "vitest";
import {
  canApplyPlan,
  isDeployConfirmation,
  nextStep,
  previousStep,
  progressPercent,
  STEP_IDS,
  stepIndex,
} from "./flow";

describe("flow", () => {
  it("walks forward and backward through the steps", () => {
    expect(stepIndex("environment")).toBe(0);
    expect(nextStep("environment")).toBe("cloudflare");
    expect(nextStep("cloudflare")).toBe("storage");
    expect(nextStep("storage")).toBe("administrator");
    expect(nextStep("result")).toBe("result");
    expect(previousStep("environment")).toBe("environment");
    expect(previousStep("storage")).toBe("cloudflare");
    expect(previousStep("review")).toBe("administrator");
  });

  it("computes progress percentages", () => {
    expect(progressPercent(STEP_IDS[0]!)).toBe(14);
    expect(progressPercent("result")).toBe(100);
  });

  it("accepts only the exact deployment confirmation", () => {
    expect(isDeployConfirmation("DEPLOY")).toBe(true);
    expect(isDeployConfirmation("  DEPLOY  ")).toBe(true);
    expect(isDeployConfirmation("deploy")).toBe(false);
    expect(isDeployConfirmation("DEPLOY NOW")).toBe(false);
  });

  it("only applies unblocked plans", () => {
    expect(canApplyPlan({ blocked: false })).toBe(true);
    expect(canApplyPlan({ blocked: true })).toBe(false);
    expect(canApplyPlan(null)).toBe(false);
  });
});
