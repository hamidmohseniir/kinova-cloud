export const STEP_IDS = [
  "environment",
  "cloudflare",
  "storage",
  "administrator",
  "review",
  "deploy",
  "result",
] as const;

export type StepId = (typeof STEP_IDS)[number];

export function stepIndex(id: StepId): number {
  return STEP_IDS.indexOf(id);
}

export function nextStep(id: StepId): StepId {
  const index = stepIndex(id);
  return STEP_IDS[Math.min(index + 1, STEP_IDS.length - 1)] ?? id;
}

export function previousStep(id: StepId): StepId {
  const index = stepIndex(id);
  return STEP_IDS[Math.max(index - 1, 0)] ?? id;
}

export function progressPercent(id: StepId): number {
  return Math.round(((stepIndex(id) + 1) / STEP_IDS.length) * 100);
}

export function isDeployConfirmation(value: string): boolean {
  return value.trim() === "DEPLOY";
}

export function canApplyPlan(plan: { blocked: boolean } | null): boolean {
  return plan !== null && !plan.blocked;
}
