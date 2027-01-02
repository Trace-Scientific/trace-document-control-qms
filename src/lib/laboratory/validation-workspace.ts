import type { ValidationAssignmentEntry } from "./validation-assignment";
import type { QualitySourceFollowUp } from "../quality/source-follow-up";

export type ValidationStatus = "DRAFT" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
export type ValidationOutcome = "PASS" | "FAIL";
export type ValidationTransition = Exclude<ValidationStatus, "DRAFT">;

export interface ValidationProjectSummary {
  id: string;
  projectNumber: string;
  title: string;
  status: ValidationStatus;
}

export interface ValidationProjectDetail extends ValidationProjectSummary {
  objective: string;
  assignmentHistory?: ValidationAssignmentEntry[];
  canLinkQualityFollowUp?: boolean;
  methodId: string;
  methodCode: string;
  methodName: string;
  methodStatus: "DRAFT" | "ACTIVE" | "RETIRED";
  versionLabel: string;
  criteria: {
    id: string;
    criterionCode: string;
    description: string;
    acceptanceRule: string;
    result: {
      id: string;
      outcome: ValidationOutcome;
      observedResult: string;
      qualityFollowUp?: QualitySourceFollowUp|null;
      recordedAt: string;
      evidence: { name: string; available: boolean } | null;
    } | null;
  }[];
  history: { id: string; toStatus: ValidationStatus; reason: string; recordedAt: string }[];
}

export function validationTransitionError(
  status: ValidationStatus,
  next: ValidationTransition,
  results: readonly (ValidationOutcome | null)[],
) {
  if (status === "DRAFT" && next === "IN_PROGRESS") {
    return results.length ? null : "Add at least one criterion before starting the project.";
  }
  if (status === "IN_PROGRESS" && next === "COMPLETED") {
    if (results.includes("FAIL")) return "A project with failed criteria cannot be completed.";
    return results.length && results.every(result => result === "PASS")
      ? null : "Record a passing result for every criterion before completing the project.";
  }
  if ((status === "DRAFT" || status === "IN_PROGRESS") && next === "CANCELLED") return null;
  return "That status change is unavailable for this project.";
}
