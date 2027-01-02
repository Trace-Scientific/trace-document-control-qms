import type { PtAssignmentEntry } from "./pt-work-assignment";
import type { QualityEventFollowUp } from "../quality/system-follow-up";

export const PT_QUALITY_EVENT_SOURCE = "PROFICIENCY_TESTING";

export type PtEvidence = { id: string; name: string; available: boolean };

export interface PtEvent {
  id: string;
  eventCode: string;
  status: "SCHEDULED" | "OPEN" | "SUBMITTED" | "SCORED" | "CLOSED" | "CANCELLED";
  dueAt: string | null;
  laboratoryMethodVersionId: string;
}

export interface PtProgram {
  id: string;
  programCode: string;
  providerName: string;
  status: "ACTIVE" | "INACTIVE";
  laboratoryTestId: string;
  laboratoryMethodId: string;
  events: PtEvent[];
}

export interface PtEventRecord {
  status: PtEvent["status"];
  assignmentHistory?: PtAssignmentEntry[];
  submission: { reportedResult: string; submittedAt: string; evidence?: PtEvidence | null } | null;
  score: { outcome: "SATISFACTORY" | "UNSATISFACTORY"; scoreSummary: string; scoredAt: string; evidence?: PtEvidence | null } | null;
  followUps: { id: string; description: string; recordedAt: string; evidence?: PtEvidence | null }[];
  qualityEvent?: QualityEventFollowUp | null;
  closureReady?: boolean;
  actions: { id: string; toStatus: PtEvent["status"]; reason: string; createdAt: string }[];
}

export function ptClosureReady(record:PtEventRecord, linked: "UNLINKED"|"AWAITING_CLOSURE"|"SIGNED_CLOSED") {
  return !!record.score && (linked==="SIGNED_CLOSED" || (linked==="UNLINKED" && (record.score.outcome==="SATISFACTORY" || record.followUps.length>0)));
}

export function ptEventTransitions(status: PtEvent["status"], record: PtEventRecord) {
  if (status === "SCHEDULED") return ["OPEN", "CANCELLED"] as const;
  if (status === "OPEN") return ["CANCELLED"] as const;
  if (status === "SCORED" && record.score &&
      (record.closureReady ?? ptClosureReady(record,record.qualityEvent?(record.qualityEvent.status==="CLOSED"&&record.qualityEvent.closedAt?"SIGNED_CLOSED":"AWAITING_CLOSURE"):"UNLINKED"))) {
    return ["CLOSED"] as const;
  }
  return [];
}
