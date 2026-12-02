export const STEP_IDS = [
  "environment",
  "cloudflare",
  "administrator",
  "review",
  "deploy",
  "result",
] as const;

export type StepId = (typeof STEP_IDS)[number];

export interface StepDefinition {
  id: StepId;
  title: string;
  summary: string;
}

export const STEPS: StepDefinition[] = [
  {
    id: "environment",
    title: "Environment",
    summary: "Check the local toolchain and repository before touching Cloudflare.",
  },
  {
    id: "cloudflare",
    title: "Cloudflare",
    summary: "Validate a scoped API token and inspect the permissions it grants.",
  },
  {
    id: "administrator",
    title: "Administrator",
    summary: "Collect the initial owner account for this family installation.",
  },
  {
    id: "review",
    title: "Review",
    summary: "Inspect the real deployment plan and every resource change.",
  },
  {
    id: "deploy",
    title: "Deploy",
    summary: "Confirm and apply the plan, then verify the deployed worker.",
  },
  {
    id: "result",
    title: "Result",
    summary: "Deployment summary, health checks, and update status.",
  },
];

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

export interface PlanLike {
  blocked: boolean;
  requiresConfirmation: boolean;
  summary: { create: number; update: number; reuse: number; skip: number; blocked: number };
  actions: { action: string }[];
}

export function planHeadline(plan: PlanLike): string {
  const { create, update, reuse, skip, blocked } = plan.summary;
  const parts = [
    `${create} create`,
    `${update} update`,
    `${reuse} reuse`,
    `${skip} skip`,
    `${blocked} blocked`,
  ];
  return parts.join(" · ");
}

export function canApplyPlan(plan: PlanLike | null): boolean {
  return plan !== null && !plan.blocked;
}
