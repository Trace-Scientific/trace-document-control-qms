import type { Prisma } from "@prisma/client";
import { PrismaEquipmentOperationsStore } from "../equipment/operations-store";
import { evaluateAuthorization, type AuthorizationContext } from "../security/authorization";
import { reviewSnapshotSources, type ReviewSnapshotSource } from "./management-review-workspace";

const permissions: Record<ReviewSnapshotSource, string[]> = {
  PT: ["lab_test.read"],
  TRAINING: ["training.read"],
  EQUIPMENT: ["equipment.read"],
  DOCUMENTS: ["document.read", "document.review.manage"],
  AUDITS: ["audit.read"],
};

export function readableReviewSnapshotSources(context: AuthorizationContext) {
  const { organizationId } = context;
  return reviewSnapshotSources.filter(source => permissions[source].every(permission =>
    evaluateAuthorization(context, { organizationId, permission }).allowed));
}

type Metrics = Record<string, number>;

async function ptMetrics(client: Prisma.TransactionClient, organizationId: string, asOf: Date): Promise<Metrics> {
  const [metrics] = await client.$queryRaw<Metrics[]>`
    SELECT count(*)::int AS "PT events in register",
      count(*) FILTER (WHERE e.status = 'SCHEDULED')::int AS "Scheduled",
      count(*) FILTER (WHERE e.status = 'OPEN')::int AS "Open for reporting",
      count(*) FILTER (WHERE e.status = 'SUBMITTED')::int AS "Awaiting provider score",
      count(*) FILTER (WHERE e.status IN ('SCHEDULED', 'OPEN') AND e."dueAt" < ${asOf})::int AS "Past-due PT events awaiting submission",
      count(*) FILTER (WHERE score.outcome = 'SATISFACTORY')::int AS "Satisfactory scores",
      count(*) FILTER (WHERE score.outcome = 'UNSATISFACTORY')::int AS "Unsatisfactory scores",
      count(*) FILTER (WHERE e.status = 'SCORED' AND score.outcome = 'UNSATISFACTORY')::int AS "Unsatisfactory events still open"
    FROM "ProficiencyTestingEvent" e
    LEFT JOIN "ProficiencyTestingScore" score
      ON score."organizationId" = e."organizationId" AND score."proficiencyTestingEventId" = e.id
    WHERE e."organizationId" = ${organizationId}::uuid AND e.status <> 'CANCELLED'
  `;
  return metrics;
}

async function trainingMetrics(client: Prisma.TransactionClient, organizationId: string, asOf: Date): Promise<Metrics> {
  const today = asOf.toISOString().slice(0, 10);
  const [metrics] = await client.$queryRaw<Metrics[]>`
    SELECT count(*) FILTER (WHERE status = 'ASSIGNED')::int AS "Open training assignments",
      count(*) FILTER (WHERE status = 'ASSIGNED' AND "dueAt" < ${today}::date)::int AS "Overdue training assignments",
      count(*) FILTER (WHERE status = 'COMPLETED')::int AS "Completed training assignments",
      count(*) FILTER (WHERE status = 'CANCELLED')::int AS "Cancelled training assignments"
    FROM "TrainingAssignment" WHERE "organizationId" = ${organizationId}::uuid
  `;
  return metrics;
}

async function equipmentMetrics(client: Prisma.TransactionClient, organizationId: string): Promise<Metrics> {
  const metrics = await new PrismaEquipmentOperationsStore().analytics(organizationId, client);
  return {
    "Equipment in register": metrics.total,
    "Active equipment": metrics.active,
    "Out-of-service equipment": metrics.outOfService,
    "Active compliance holds": metrics.activeHolds,
    "Calibrations due within 30 days": metrics.calibrationDue30,
    "Maintenance due within 30 days": metrics.maintenanceDue30,
  };
}

async function documentMetrics(client: Prisma.TransactionClient, organizationId: string, asOf: Date): Promise<Metrics> {
  const [metrics] = await client.$queryRaw<Metrics[]>`
    SELECT count(DISTINCT d.id)::int AS "Current effective documents",
      count(*) FILTER (WHERE t.status = 'PENDING')::int AS "Pending reviews of current versions",
      count(*) FILTER (WHERE t.status = 'PENDING' AND t."dueAt" < ${asOf})::int AS "Overdue reviews of current versions"
    FROM "Document" d
    JOIN "DocumentVersion" v ON v."organizationId" = d."organizationId" AND v.id = d."currentVersionId"
    LEFT JOIN "DocumentReviewTask" t ON t."organizationId" = v."organizationId" AND t."documentVersionId" = v.id
    WHERE d."organizationId" = ${organizationId}::uuid AND d."lifecycleState" = 'ACTIVE' AND v.status = 'EFFECTIVE'
  `;
  return metrics;
}

async function auditMetrics(client: Prisma.TransactionClient, organizationId: string): Promise<Metrics> {
  const [metrics] = await client.$queryRaw<Metrics[]>`
    SELECT count(DISTINCT a.id) FILTER (WHERE a.status = 'PLANNED')::int AS "Planned audits",
      count(DISTINCT a.id) FILTER (WHERE a.status = 'IN_PROGRESS')::int AS "Audits in progress",
      count(DISTINCT a.id) FILTER (WHERE a.status = 'COMPLETED')::int AS "Completed audits",
      count(f.id) FILTER (WHERE f.status <> 'CLOSED')::int AS "Unclosed findings",
      count(f.id) FILTER (WHERE f.status <> 'CLOSED' AND f.severity IN ('MAJOR', 'CRITICAL'))::int AS "Unclosed major or critical findings"
    FROM "Audit" a LEFT JOIN "AuditFinding" f ON f."organizationId" = a."organizationId" AND f."auditId" = a.id
    WHERE a."organizationId" = ${organizationId}::uuid AND a.status <> 'CANCELLED'
  `;
  return metrics;
}

const readMetrics: Record<ReviewSnapshotSource, (client: Prisma.TransactionClient, organizationId: string, asOf: Date) => Promise<Metrics>> = {
  PT: ptMetrics,
  TRAINING: trainingMetrics,
  EQUIPMENT: equipmentMetrics,
  DOCUMENTS: documentMetrics,
  AUDITS: auditMetrics,
};

export async function collectReviewSnapshot(client: Prisma.TransactionClient, context: AuthorizationContext, source: ReviewSnapshotSource) {
  if (!readableReviewSnapshotSources(context).includes(source)) throw new Error("Access denied");
  const [clock] = await client.$queryRaw<{ capturedAt: Date }[]>`SELECT CURRENT_TIMESTAMP AS "capturedAt"`;
  return {
    capturedAt: clock.capturedAt.toISOString(),
    metrics: await readMetrics[source](client, context.organizationId, clock.capturedAt),
  };
}
