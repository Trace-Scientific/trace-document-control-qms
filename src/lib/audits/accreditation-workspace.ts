import type { AuditAssignmentEntry } from "./audit-work-assignment";
import type { QualitySourceFollowUp } from "../quality/source-follow-up";
export const findingSeverities = ["OBSERVATION", "MINOR", "MAJOR", "CRITICAL"] as const;
export const evidenceTypes = ["POLICY", "PROCEDURE", "RECORD", "REPORT", "AUDIT_EVIDENCE", "MANAGEMENT_REVIEW", "OTHER"] as const;
export const assessmentOutcomes = ["NOT_ASSESSED", "COMPLIANT", "PARTIALLY_COMPLIANT", "NONCOMPLIANT"] as const;

export type AuditStatus = "PLANNED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
export type FindingStatus = "OPEN" | "UNDER_REVIEW" | "CLOSED";
export type EvidenceType = typeof evidenceTypes[number];
export type AssessmentOutcome = typeof assessmentOutcomes[number];
export type EvidenceState = "CURRENT" | "EXPIRED" | "FUTURE" | "UNAVAILABLE";

export type AccreditationProgram = {
  id: string; programCode: string; name: string; authorityName: string; status: "ACTIVE" | "INACTIVE";
};
export type Requirement = { id: string; requirementCode: string; title: string; requirementText: string };
export type RequirementCoverage = Pick<Requirement, "id" | "requirementCode" | "title"> & {
  evidenceCount: number; currentEvidenceCount: number; latestOutcome: AssessmentOutcome | null;
};
export type RequirementEvidenceRecord = {
  evidence: {
    id: string; evidenceType: EvidenceType; description: string; state: EvidenceState;
    effectiveAt: string | null; expiresAt: string | null;
    file: { name: string; available: boolean } | null;
  }[];
  assessments: { id: string; outcome: AssessmentOutcome; rationale: string; assessedAt: string }[];
};
type History<T> = { id: string; status: T; reason: string; recordedAt: string }[];
export type AuditSummary = { id: string; auditNumber: string; title: string; status: AuditStatus };
export type AuditRecord = AuditSummary & {
  scope: string; scheduledStartAt: string | null; programName: string | null; programId: string | null;
  canLinkQualityFollowUp?:boolean;
  assignmentHistory: AuditAssignmentEntry[];
  requirements: Pick<Requirement, "id" | "requirementCode" | "title">[];
  findings: {
    id: string; findingNumber: string; description: string; severity: typeof findingSeverities[number]; status: FindingStatus;
    requirementCode: string | null; requirementId: string | null; qualityFollowUp?:QualitySourceFollowUp|null; assignmentHistory:AuditAssignmentEntry[]; history: History<FindingStatus>;
  }[];
  history: History<AuditStatus>;
};

export function allowedAuditTransitions(status: AuditStatus): readonly Exclude<AuditStatus, "PLANNED">[] {
  if (status === "PLANNED") return ["IN_PROGRESS", "CANCELLED"];
  if (status === "IN_PROGRESS") return ["COMPLETED", "CANCELLED"];
  return [];
}

export function allowedFindingTransitions(status: FindingStatus): readonly FindingStatus[] {
  if (status === "OPEN") return ["UNDER_REVIEW"];
  if (status === "UNDER_REVIEW") return ["OPEN", "CLOSED"];
  return [];
}
