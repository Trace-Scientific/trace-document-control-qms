import { createHash } from "node:crypto";
import { z } from "zod";
import { db } from "../db";
import { evaluateAuthorization, type AuthorizationContext } from "../security/authorization";
import { PrismaQualityEventSystemIntakeStore } from "../quality/system-intake-store";
import { QA_MEASUREMENT_SOURCE } from "./measurement-follow-up";
import { authorizeQa, QaAccessDenied, QaConflict } from "./plans";

const input = z.object({
  severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]),
  reason: z.string().trim().min(1).max(2000),
}).strict();

export async function initiateQaMeasurementQualityEvent(context: AuthorizationContext, measurementId: string, raw: unknown) {
  authorizeQa(context, "qa.manage");
  for (const permission of ["quality_event.manage", "quality_event.read"]) {
    if (!evaluateAuthorization(context, { organizationId: context.organizationId, permission }).allowed) throw new QaAccessDenied();
  }
  const id = z.string().uuid().parse(measurementId);
  const v = input.parse(raw);
  const [measurement] = await db.$queryRaw<Array<{ id: string; classification: string; value: string | null; periodStart: string; periodEnd: string }>>`
    SELECT id, classification, value::text, "periodStart"::text, "periodEnd"::text
    FROM "QaMeasurement" WHERE "organizationId"=${context.organizationId}::uuid AND id=${id}::uuid
  `;
  if (!measurement || !["WARNING", "OUTSIDE_LIMIT"].includes(measurement.classification)) {
    throw new QaConflict("Measurement unavailable or not eligible for escalation");
  }
  const description = `QA measurement ${id}; period ${measurement.periodStart} to ${measurement.periodEnd}; classification ${measurement.classification}; value ${measurement.value}. Review reason: ${v.reason}`;
  const result = await new PrismaQualityEventSystemIntakeStore().ingest({
    organizationId: context.organizationId,
    sourceSystem: QA_MEASUREMENT_SOURCE,
    sourceKey: measurement.id,
    payloadHash: createHash("sha256").update(JSON.stringify({ id: measurement.id, severity: v.severity, reason: v.reason })).digest("hex"),
    reportedByUserId: context.userId,
    ownerUserId: null,
    type: "NONCONFORMANCE",
    severity: v.severity,
    summary: `QA indicator review: ${measurement.classification}`,
    description,
    discoveredAt: new Date(),
    dueAt: null,
  });
  return { eventId: result.event.id, eventNumber: result.event.eventNumber, created: result.created };
}
