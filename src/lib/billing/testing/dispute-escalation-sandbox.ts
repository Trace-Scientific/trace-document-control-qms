import { z } from "zod";
import { elapsedUtcDays } from "./dispute-reconciliation-report";

const reason = z.enum([
  "OUTCOME_PENDING", "OUTCOME_CONFLICT", "FINANCIAL_REVIEW_PENDING", "BALANCE_MISMATCH",
  "RELATED_REVIEW_PENDING", "FOLLOW_UP_PENDING", "OVERDUE_FOLLOW_UP", "SUBMISSION_PENDING", "SUBMISSION_UNSUCCESSFUL",
]);
const priority = z.enum(["STANDARD", "URGENT"]);
const reviewerId = z.string().min(1).max(100);
const note = z.string().trim().min(1).max(300);

export const openEscalation = z.object({
  action: z.literal("ESCALATE_EXCEPTION"), reason, priority, note,
  assigneeId: reviewerId, dueDate: z.iso.date(),
});
export const assignEscalation = z.object({
  action: z.literal("ASSIGN_ESCALATION"), escalationId: z.string().uuid(), assigneeId: reviewerId, note,
});
export const acknowledgeEscalation = z.object({
  action: z.literal("ACKNOWLEDGE_ESCALATION"), escalationId: z.string().uuid(), note,
});
export const resolveEscalation = z.object({
  action: z.literal("RESOLVE_ESCALATION"), escalationId: z.string().uuid(), note,
  acceptUnsuccessfulSubmission: z.literal(true).optional(),
});

type EscalationCommand = z.infer<typeof openEscalation | typeof assignEscalation |
  typeof acknowledgeEscalation | typeof resolveEscalation> & { idempotencyKey: string };

export type Escalation = {
  id: string;
  reason: z.infer<typeof reason>;
  priority: z.infer<typeof priority>;
  assigneeId: string;
  assignmentKey: string;
  dueDate: string;
  openedBy: string;
  openedAt: string;
  acknowledgedAt?: string;
  resolvedBy?: string;
  resolvedAt?: string;
  resolution?: "CLEARED" | "SUBMISSION_EXCEPTION_ACCEPTED";
};

export function describeEscalations(escalations: readonly Escalation[], asOf: string) {
  return escalations.map(item => ({
    ...item,
    status: item.resolvedAt ? "RESOLVED" as const : item.acknowledgedAt ? "ACKNOWLEDGED" as const : "OPEN" as const,
    ageDays: elapsedUtcDays(item.openedAt, item.resolvedAt ?? asOf),
    overdue: !item.resolvedAt && item.dueDate < asOf.slice(0, 10),
  }));
}

export function applyEscalation(
  escalations: Escalation[],
  command: EscalationCommand,
  options: {
    currentExceptions: readonly string[];
    canAcceptUnsuccessfulSubmission: boolean;
    reviewerId: string;
    recordedAt: string;
    canAssign: (id: string) => boolean;
  },
) {
  if (command.action === "ESCALATE_EXCEPTION") {
    if (!options.currentExceptions.includes(command.reason)) return { disposition: "EXCEPTION_UNAVAILABLE" } as const;
    if (escalations.some(item => item.reason === command.reason && !item.resolvedAt)) {
      return { disposition: "ESCALATION_ALREADY_OPEN" } as const;
    }
    if (!options.canAssign(command.assigneeId)) return { disposition: "ASSIGNEE_UNAVAILABLE" } as const;
    if (command.dueDate < options.recordedAt.slice(0, 10)) return { disposition: "DUE_DATE_PASSED" } as const;
    const escalation: Escalation = {
      id: command.idempotencyKey, reason: command.reason, priority: command.priority, assigneeId: command.assigneeId,
      assignmentKey: command.idempotencyKey,
      dueDate: command.dueDate, openedBy: options.reviewerId, openedAt: options.recordedAt,
    };
    escalations.push(escalation);
    return { disposition: "RECORDED", escalation } as const;
  }

  const escalation = escalations.find(item => item.id === command.escalationId.toLowerCase());
  if (!escalation || escalation.resolvedAt) return { disposition: "ESCALATION_UNAVAILABLE" } as const;

  switch (command.action) {
    case "ASSIGN_ESCALATION":
      if (!options.canAssign(command.assigneeId)) return { disposition: "ASSIGNEE_UNAVAILABLE" } as const;
      if (escalation.assigneeId === command.assigneeId) return { disposition: "ASSIGNEE_UNCHANGED" } as const;
      escalation.assigneeId = command.assigneeId;
      escalation.assignmentKey = command.idempotencyKey;
      delete escalation.acknowledgedAt;
      break;
    case "ACKNOWLEDGE_ESCALATION":
      if (escalation.assigneeId !== options.reviewerId) return { disposition: "ESCALATION_ASSIGNED_TO_OTHER_REVIEWER" } as const;
      if (escalation.acknowledgedAt) return { disposition: "ALREADY_ACKNOWLEDGED" } as const;
      escalation.acknowledgedAt = options.recordedAt;
      break;
    case "RESOLVE_ESCALATION":
      if (!escalation.acknowledgedAt) return { disposition: "ACKNOWLEDGMENT_REQUIRED" } as const;
      if (escalation.assigneeId === options.reviewerId) return { disposition: "INDEPENDENT_REVIEW_REQUIRED" } as const;
      if (command.acceptUnsuccessfulSubmission &&
          (escalation.reason !== "SUBMISSION_UNSUCCESSFUL" || !options.canAcceptUnsuccessfulSubmission)) {
        return { disposition: "SUBMISSION_EXCEPTION_UNAVAILABLE" } as const;
      }
      if (!command.acceptUnsuccessfulSubmission && options.currentExceptions.includes(escalation.reason)) {
        return { disposition: "EXCEPTION_STILL_ACTIVE" } as const;
      }
      escalation.resolution = command.acceptUnsuccessfulSubmission ? "SUBMISSION_EXCEPTION_ACCEPTED" : "CLEARED";
      escalation.resolvedBy = options.reviewerId;
      escalation.resolvedAt = options.recordedAt;
      break;
  }
  return { disposition: "RECORDED", escalation } as const;
}
