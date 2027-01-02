import { z } from "zod";
import type { AuthorizationContext } from "../security/authorization";
import { canLinkQualityFollowUp, QualityFollowUpError, QualityFollowUpService } from "../quality/source-follow-up";
import { PrismaQualityFollowUpStore } from "../quality/source-follow-up-store";
import { QA_MEASUREMENT_SOURCE } from "./measurement-follow-up";
import { QaAccessDenied, QaConflict } from "./plans";

const input = z.object({
  severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]),
  reason: z.string().trim().min(1).max(2000),
}).strict();

// Compatibility for clients using the original create-only route; the exact
// same source identity and transaction now serve both create and reuse.
export async function initiateQaMeasurementQualityEvent(context: AuthorizationContext, measurementId: string, raw: unknown) {
  if (!canLinkQualityFollowUp(context, QA_MEASUREMENT_SOURCE)) throw new QaAccessDenied();
  const sourceId = z.uuid().parse(measurementId);
  const { severity, reason } = input.parse(raw);
  try {
    const result = await new QualityFollowUpService(new PrismaQualityFollowUpStore()).link(context, {
      source: QA_MEASUREMENT_SOURCE, sourceId, operation: "CREATE", severity, reason,
    });
    return { eventId: result.followUp.eventId, eventNumber: result.followUp.eventNumber, created: result.created };
  } catch (error) {
    if (error instanceof QualityFollowUpError) throw new QaConflict("Measurement unavailable or not eligible for escalation");
    throw error;
  }
}
