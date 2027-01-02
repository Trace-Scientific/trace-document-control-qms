import type { CustomerOnboardingProgress } from "./customer-accounts";

export const onboardingSteps = [
  "CONTRACT", "START_ONBOARDING", "LABORATORY", "ENROLLMENT", "SUBSCRIPTION",
  "CAPACITY", "ACTIVATION", "FIRST_SIGN_IN", "BILLING_CONTACTS", "LAB_SETUP",
  "BILLING_RESTRICTED", "SETUP_COMPLETE", "INACTIVE_ACCOUNT",
] as const;
export type OnboardingStep = typeof onboardingSteps[number];
export const onboardingLabels: Record<OnboardingStep, string> = {
  CONTRACT: "Record contract date",
  START_ONBOARDING: "Start onboarding",
  LABORATORY: "Create or link laboratory",
  ENROLLMENT: "Review administrator enrollment",
  SUBSCRIPTION: "Review subscription",
  CAPACITY: "Review contracted capacity",
  ACTIVATION: "Review customer activation",
  FIRST_SIGN_IN: "Await first laboratory sign-in",
  BILLING_CONTACTS: "Review billing contacts",
  LAB_SETUP: "Review site and department setup",
  BILLING_RESTRICTED: "Billing readiness unavailable",
  SETUP_COMPLETE: "Recorded setup complete",
  INACTIVE_ACCOUNT: "Inactive customer",
};
export const actionableOnboardingSteps = [
  "CONTRACT", "START_ONBOARDING", "LABORATORY", "ENROLLMENT", "SUBSCRIPTION",
  "CAPACITY", "ACTIVATION", "FIRST_SIGN_IN", "BILLING_CONTACTS", "LAB_SETUP",
] as const;

export function overContractedCapacity(progress: CustomerOnboardingProgress): boolean {
  return [progress.fullUserCapacity, progress.limitedUserCapacity, progress.siteCapacity]
    .some(capacity => capacity !== null && capacity.allowance !== null && capacity.occupied > capacity.allowance);
}

/** Operational recommendation, never an authorization decision. In particular,
 * an already active linked lab does not require a platform enrollment invitation. */
export function nextOnboardingStep(progress: CustomerOnboardingProgress): OnboardingStep {
  if (progress.customerStatus === "SUSPENDED" || progress.customerStatus === "TERMINATED") return "INACTIVE_ACCOUNT";
  if (progress.customerStatus === "PROSPECT") return progress.contractDateRecorded?"START_ONBOARDING":"CONTRACT";
  if (progress.laboratoryActive === null) return "LABORATORY";
  if (!progress.laboratoryActive && !progress.activationAdministratorReady) return "ENROLLMENT";
  if (progress.subscription !== null && progress.subscription !== "ACTIVE") return "SUBSCRIPTION";
  if (overContractedCapacity(progress) || (progress.subscription==="ACTIVE" && (
    progress.fullUserCapacity?.allowance==null || progress.siteCapacity?.allowance==null ||
    (progress.limitedUserCapacity?.allowance==null && (progress.limitedUserCapacity?.occupied??0)>0) ||
    (progress.siteCapacity?.allowance===0 && progress.activeSites===0)
  ))) return "CAPACITY";
  if (!progress.contractDateRecorded) return "CONTRACT";
  if (progress.customerStatus === "ONBOARDING" || !progress.laboratoryActive) {
    if (progress.subscription === null) return "BILLING_RESTRICTED";
    return "ACTIVATION";
  }
  if (!progress.laboratorySignInRecorded) return "FIRST_SIGN_IN";
  if (progress.billingContactsRecorded === false) return "BILLING_CONTACTS";
  if (progress.activeSites === 0 || progress.activeDepartments === 0) return "LAB_SETUP";
  if (progress.subscription === null || progress.billingContactsRecorded === null) return "BILLING_RESTRICTED";
  return "SETUP_COMPLETE";
}

export type OnboardingQueueRow = {
  id: string; accountCode: string; displayName: string; lockVersion:number;
  progress: CustomerOnboardingProgress; step: OnboardingStep;
};
export type OnboardingQueue = {
  observedAt: string; matched: number; total: number; page: number; pageSize: number;
  counts: Partial<Record<OnboardingStep, number>>; rows: OnboardingQueueRow[];
};
export type OnboardingQueueFilter = {
  search: string; status: "ALL" | "PROSPECT" | "ONBOARDING" | "ACTIVE";
  step: OnboardingStep | "ALL" | "ATTENTION"; page: number;
};

export function buildOnboardingQueue(
  rows: readonly (Omit<OnboardingQueueRow, "step">)[],
  filter: OnboardingQueueFilter, observedAt: string,
): OnboardingQueue {
  const pageSize=25;
  const classified=rows.map(row=>({...row,step:nextOnboardingStep(row.progress)}));
  const counts: OnboardingQueue["counts"]={};
  for(const {step} of classified) counts[step]=(counts[step]??0)+1;
  const priority:readonly string[]=onboardingSteps;
  const filtered=classified.filter(row=>filter.step==="ALL" ||
    filter.step==="ATTENTION" && (actionableOnboardingSteps as readonly string[]).includes(row.step) ||
    row.step===filter.step).sort((a,b)=>priority.indexOf(a.step)-priority.indexOf(b.step) || a.displayName.localeCompare(b.displayName) || a.id.localeCompare(b.id));
  return {observedAt,matched:classified.length,total:filtered.length,page:filter.page,pageSize,counts,
    rows:filtered.slice((filter.page-1)*pageSize,filter.page*pageSize)};
}
