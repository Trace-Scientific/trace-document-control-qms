import { z } from "zod";
import type { AuthorizationContext } from "../security/authorization";
import { canLinkQualityFollowUp, QualityFollowUpError, QualityFollowUpService } from "../quality/source-follow-up";
import { PrismaQualityFollowUpStore } from "../quality/source-follow-up-store";
import { ProficiencyTestingError } from "./proficiency-testing";
import { PT_QUALITY_EVENT_SOURCE } from "./proficiency-testing-workspace";

const escalation = z.object({
  severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]),
  reason: z.string().trim().min(1).max(2000),
}).strict();

export function canEscalatePtEvent(context: AuthorizationContext) {
  return canLinkQualityFollowUp(context, PT_QUALITY_EVENT_SOURCE);
}

// Compatibility with earlier clients. The shared service locks the PT event
// and preserves the original immutable source key on every exact retry.
export async function escalatePtEvent(context: AuthorizationContext, eventId: string, input: unknown) {
  if (!canEscalatePtEvent(context)) throw new Error("Access denied");
  const sourceId = z.uuid().parse(eventId);
  const { severity, reason } = escalation.parse(input);
  try {
    const result = await new QualityFollowUpService(new PrismaQualityFollowUpStore()).link(context, {
      source: PT_QUALITY_EVENT_SOURCE, sourceId, operation: "CREATE", severity, reason,
    });
    return { eventId: result.followUp.eventId, eventNumber: result.followUp.eventNumber, created: result.created };
  } catch (error) {
    if (error instanceof QualityFollowUpError) throw new ProficiencyTestingError("Select a proficiency testing event with an unsatisfactory score.");
    throw error;
  }
}
