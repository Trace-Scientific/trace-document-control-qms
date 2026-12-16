import { createHash } from "node:crypto";
import { z } from "zod";
import { db } from "../db";
import { PrismaQualityEventSystemIntakeStore } from "../quality/system-intake-store";
import { evaluateAuthorization, type AuthorizationContext } from "../security/authorization";
import { ProficiencyTestingError } from "./proficiency-testing";
import { PT_QUALITY_EVENT_SOURCE } from "./proficiency-testing-workspace";

const escalation = z.object({
  severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]),
  reason: z.string().trim().min(1).max(2000),
}).strict();

export function canEscalatePtEvent(context: AuthorizationContext) {
  return ["lab_test.read", "lab_test.manage", "quality_event.read", "quality_event.manage"].every(permission =>
    evaluateAuthorization(context, { organizationId: context.organizationId, permission }).allowed);
}

export async function escalatePtEvent(context: AuthorizationContext, eventId: string, input: unknown) {
  if (!canEscalatePtEvent(context)) throw new Error("Access denied");
  const id = z.uuid().parse(eventId);
  const { severity, reason } = escalation.parse(input);
  const { organizationId } = context;
  const [event] = await db.$queryRaw<{ id: string; eventCode: string; programCode: string }[]>`
    SELECT e.id, e."eventCode", p."programCode" FROM "ProficiencyTestingEvent" e
    JOIN "ProficiencyTestingScore" s ON s."organizationId" = e."organizationId" AND s."proficiencyTestingEventId" = e.id
    JOIN "ProficiencyTestingProgram" p ON p."organizationId" = e."organizationId" AND p.id = e."proficiencyTestingProgramId"
    WHERE e."organizationId" = ${organizationId}::uuid AND e.id = ${id}::uuid
      AND e.status IN ('SCORED', 'CLOSED') AND s.outcome = 'UNSATISFACTORY'
  `;
  if (!event) throw new ProficiencyTestingError("Select a proficiency testing event with an unsatisfactory score.");
  const outcome = await new PrismaQualityEventSystemIntakeStore().ingest({
    organizationId, sourceSystem: PT_QUALITY_EVENT_SOURCE, sourceKey: event.id,
    payloadHash: createHash("sha256").update(JSON.stringify({ id: event.id, severity, reason })).digest("hex"),
    reportedByUserId: context.userId, ownerUserId: null, dueAt: null, discoveredAt: new Date(),
    type: "PT_FAILURE", severity, summary: `Unsatisfactory proficiency testing: ${event.eventCode}`,
    description: `Proficiency testing program ${event.programCode}, event ${event.eventCode} (${event.id}). Review reason: ${reason}`,
  });
  return { eventId: outcome.event.id, eventNumber: outcome.event.eventNumber, created: outcome.created };
}
