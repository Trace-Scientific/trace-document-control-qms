import { requirementWorkProjection } from "./requirement-accountability";
import { lotWorkProjection } from "../inventory/lot-accountability";
import { supplierWorkProjection } from "../inventory/supplier-qualification-assignment";
import { equipmentWorkProjection } from "../equipment/assignment";
import { validationWorkProjection } from "../laboratory/validation-assignment";
import { currentPtAssignmentJoin } from "../laboratory/pt-work-assignment";
import { qaScheduleAttentionQuery } from "../qa/schedule-attention-query";
import { currentAuditAssignmentJoin } from "./audit-work-assignment";
import { Prisma } from "@prisma/client";
import { evaluatedCompetencyRequirementQuery } from "../training/competency-requirement-query";
import { materialLotQualityProjection,materialRecallQualityProjection } from "../inventory/quality-follow-up-projections";
import { PrismaEquipmentOperationsStore } from "../equipment/operations-store";
import { evaluateAuthorization, type AuthorizationContext } from "../security/authorization";
import { reviewSnapshotSources, type ReviewSnapshotSource } from "./management-review-workspace";

const permissions: Record<ReviewSnapshotSource, string[]> = {
  PT: ["lab_test.read"],
  TRAINING: ["training.read"],
  EQUIPMENT: ["equipment.read"],
  DOCUMENTS: ["document.read", "document.review.manage"],
  AUDITS: ["audit.read"],
  RISK:["quality_event.read"],
  QUALITY_CAPA:["quality_event.read"],
  INVENTORY_QUALITY:["inventory.read","quality_event.read"],
  COMPETENCY_COVERAGE:["training.read","personnel.read"],
  QA_SCHEDULE:["qa.read"],
  VALIDATION:["lab_test.read"],
  SUPPLIERS:["procurement.read"],
  ACCREDITATION:["accreditation.read","requirement_evidence.read"],
};

export function readableReviewSnapshotSources(context: AuthorizationContext) {
  const { organizationId } = context;
  return reviewSnapshotSources.filter(source => (source!=="COMPETENCY_COVERAGE"||context.competencyEntitled!==false)&&permissions[source].every(permission =>
    evaluateAuthorization(context, { organizationId, permission }).allowed));
}

type Metrics = Record<string, number>;

async function ptMetrics(client: Prisma.TransactionClient, organizationId: string, asOf: Date): Promise<Metrics> {
  const [metrics] = await client.$queryRaw<Metrics[]>`
    SELECT count(*)::int AS "PT events in register",
      count(*) FILTER (WHERE e.status = 'SCHEDULED')::int AS "Scheduled",
      count(*) FILTER (WHERE e.status = 'OPEN')::int AS "Open for reporting",
      count(*) FILTER (WHERE e.status = 'SUBMITTED')::int AS "Awaiting provider score",
      count(*) FILTER (WHERE e.status IN ('SCHEDULED', 'OPEN') AND COALESCE(h."dueAt",e."dueAt") < ${asOf})::int AS "Past-due PT events awaiting submission",
      count(*) FILTER (WHERE score.outcome = 'SATISFACTORY')::int AS "Satisfactory scores",
      count(*) FILTER (WHERE score.outcome = 'UNSATISFACTORY')::int AS "Unsatisfactory scores",
      count(*) FILTER (WHERE e.status = 'SCORED' AND score.outcome = 'UNSATISFACTORY')::int AS "Unsatisfactory events still open",
      count(*) FILTER (WHERE e.status NOT IN ('CLOSED','CANCELLED') AND (h.version IS NULL OR assignment_owner.status<>'ACTIVE'))::int AS "Active PT events needing assignment",
      count(*) FILTER (WHERE e.status IN ('SCHEDULED','OPEN') AND COALESCE(h."dueAt",e."dueAt") IS NULL)::int AS "PT submissions needing a deadline",
      count(*) FILTER (WHERE e.status='SCORED')::int AS "Scored PT events awaiting closure"
    FROM "ProficiencyTestingEvent" e
    LEFT JOIN "ProficiencyTestingScore" score
      ON score."organizationId" = e."organizationId" AND score."proficiencyTestingEventId" = e.id
    ${currentPtAssignmentJoin(Prisma.sql`e`)}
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

async function equipmentMetrics(client: Prisma.TransactionClient, organizationId: string,asOf:Date): Promise<Metrics> {
  const metrics = await new PrismaEquipmentOperationsStore().analytics(organizationId, client);
  const [work]=await client.$queryRaw<Metrics[]>(Prisma.sql`SELECT count(*) FILTER(WHERE "assignmentGap")::int AS "Equipment with accountability gaps",
    count(*) FILTER(WHERE "openRecalls">0)::int AS "Equipment with open recalls",
    count(*) FILTER(WHERE status='PLANNED')::int AS "Equipment awaiting qualification or activation"
    FROM (${equipmentWorkProjection(organizationId,asOf.toISOString().slice(0,10))}) w`);
  return {
    ...work,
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

async function auditMetrics(client: Prisma.TransactionClient, organizationId: string, asOf:Date): Promise<Metrics> {
  const today=asOf.toISOString().slice(0,10);
  const [metrics] = await client.$queryRaw<Metrics[]>`
    WITH audits AS (
      SELECT a.id,a.status,h."dueOn",h.version,assignment_owner.status AS owner_status
      FROM "Audit" a ${currentAuditAssignmentJoin(Prisma.sql`a`,null)}
      WHERE a."organizationId"=${organizationId}::uuid AND a.status<>'CANCELLED'
    ), findings AS (
      SELECT f.id,f.status,f.severity,h."dueOn",h.version,assignment_owner.status AS owner_status
      FROM "AuditFinding" f JOIN "Audit" a ON a."organizationId"=f."organizationId" AND a.id=f."auditId"
      ${currentAuditAssignmentJoin(Prisma.sql`a`,Prisma.sql`f.id`)}
      WHERE f."organizationId"=${organizationId}::uuid AND a.status<>'CANCELLED'
    )
    SELECT (SELECT count(*)::int FROM audits WHERE status='PLANNED') AS "Planned audits",
      (SELECT count(*)::int FROM audits WHERE status='IN_PROGRESS') AS "Audits in progress",
      (SELECT count(*)::int FROM audits WHERE status='COMPLETED') AS "Completed audits",
      (SELECT count(*)::int FROM findings WHERE status<>'CLOSED') AS "Unclosed findings",
      (SELECT count(*)::int FROM findings WHERE status<>'CLOSED' AND severity IN ('MAJOR','CRITICAL')) AS "Unclosed major or critical findings",
      (SELECT count(*)::int FROM audits WHERE status IN ('PLANNED','IN_PROGRESS') AND (version IS NULL OR owner_status<>'ACTIVE')) AS "Active audits needing assignment",
      (SELECT count(*)::int FROM audits WHERE status IN ('PLANNED','IN_PROGRESS') AND "dueOn"<${today}::date) AS "Overdue active audits",
      (SELECT count(*)::int FROM findings WHERE status<>'CLOSED' AND (version IS NULL OR owner_status<>'ACTIVE')) AS "Unclosed findings needing assignment",
      (SELECT count(*)::int FROM findings WHERE status<>'CLOSED' AND "dueOn"<${today}::date) AS "Overdue unclosed findings"
  `;
  return metrics;
}

async function riskMetrics(client:Prisma.TransactionClient,organizationId:string,asOf:Date):Promise<Metrics>{
  const [metrics]=await client.$queryRaw<Metrics[]>`
    SELECT count(*) FILTER(WHERE a.disposition<>'RETIRED')::int AS "Current risks",
      count(*) FILTER(WHERE a.disposition<>'RETIRED' AND a.score>=10)::int AS "Current high or critical scores",
      count(*) FILTER(WHERE a.disposition<>'RETIRED' AND a."reviewDueAt"<${asOf.toISOString().slice(0,10)}::date)::int AS "Overdue risk reviews",
      count(*) FILTER(WHERE a.disposition='MITIGATING')::int AS "Risks under mitigation",
      count(*) FILTER(WHERE a.disposition='ACCEPTED')::int AS "Accepted risks"
    FROM "RiskRecord" r JOIN LATERAL(SELECT * FROM "RiskAssessment" a WHERE a."organizationId"=r."organizationId" AND a."riskId"=r.id ORDER BY revision DESC LIMIT 1) a ON TRUE
    WHERE r."organizationId"=${organizationId}::uuid
  `;
  return metrics;
}
async function qualityMetrics(client:Prisma.TransactionClient,organizationId:string,asOf:Date):Promise<Metrics>{
  const [metrics]=await client.$queryRaw<Metrics[]>`
    SELECT count(DISTINCT q.id) FILTER(WHERE q.status<>'CLOSED')::int AS "Open quality events",
      count(DISTINCT q.id) FILTER(WHERE q.status='CLOSED')::int AS "Closed quality events",
      count(a.id) FILTER(WHERE q.status<>'CLOSED' AND a.status='OPEN')::int AS "Open CAPA actions",
      count(a.id) FILTER(WHERE q.status<>'CLOSED' AND a.status='OPEN' AND a."dueAt"<${asOf.toISOString().slice(0,10)}::date)::int AS "Overdue CAPA actions",
      count(a.id) FILTER(WHERE q.status<>'CLOSED' AND a.status='COMPLETED' AND NOT EXISTS(
        SELECT 1 FROM "QualityEffectivenessCheck" c WHERE c."organizationId"=a."organizationId" AND c."eventId"=a."eventId" AND c."capaActionId"=a.id AND c.result='PASS'
      ))::int AS "Completed CAPA awaiting passing effectiveness"
    FROM "QualityEvent" q LEFT JOIN "QualityCapaAction" a ON a."organizationId"=q."organizationId" AND a."eventId"=q.id
    WHERE q."organizationId"=${organizationId}::uuid
  `;
  return metrics;
}
// Inventory and shared Quality Event counts are separate: multiple source
// links for the same incident must not inflate the canonical event total.
async function inventoryQualityMetrics(client:Prisma.TransactionClient,organizationId:string,asOf:Date):Promise<Metrics>{
  const today=asOf.toISOString().slice(0,10);
  const [metrics]=await client.$queryRaw<Metrics[]>(Prisma.sql`
    WITH lot_work AS MATERIALIZED (${lotWorkProjection(organizationId,today)}), sources AS (
      SELECT id,"organizationId",active,'MATERIAL_LOT_DISPOSITION' AS kind FROM (${materialLotQualityProjection}) s WHERE s."organizationId"=${organizationId}::uuid
      UNION ALL SELECT id,"organizationId",active,'MATERIAL_RECALL_IMPACT' FROM (${materialRecallQualityProjection}) s WHERE s."organizationId"=${organizationId}::uuid
    ), links AS (
      SELECT s.*,e.id AS "eventId",COALESCE(e.status='CLOSED' AND c.id IS NOT NULL,false) AS signed
      FROM sources s LEFT JOIN "QualityEventSystemTrigger" t ON t."organizationId"=s."organizationId" AND t."sourceSystem"=s.kind AND t."sourceKey"=s.id::text
      LEFT JOIN "QualityEvent" e ON e."organizationId"=t."organizationId" AND e.id=t."eventId"
      LEFT JOIN "QualityEventClosure" c ON c."organizationId"=e."organizationId" AND c."eventId"=e.id
    )
    SELECT (SELECT count(*)::int FROM "MaterialLot" WHERE "organizationId"=${organizationId}::uuid AND status='QUARANTINED') AS "Lots in quarantine",
      (SELECT count(*)::int FROM "MaterialLot" WHERE "organizationId"=${organizationId}::uuid AND status='QUARANTINED'
        AND material_lot_quality_closure_pending("organizationId",id)) AS "Quarantined lots awaiting linked signed closure",
      count(*) FILTER(WHERE kind='MATERIAL_LOT_DISPOSITION' AND active AND "eventId" IS NULL)::int AS "Eligible adverse dispositions not linked",
      count(*) FILTER(WHERE kind='MATERIAL_RECALL_IMPACT' AND active)::int AS "Open recall impact reviews",
      count(*) FILTER(WHERE kind='MATERIAL_RECALL_IMPACT' AND active AND NOT EXISTS(
        SELECT 1 FROM "MaterialRecallImpactActionEvent" a WHERE a."organizationId"=links."organizationId" AND a."materialRecallImpactId"=links.id AND a.action='DISPOSITION'
      ))::int AS "Open impacts awaiting disposition",
      count(*) FILTER(WHERE kind='MATERIAL_RECALL_IMPACT' AND NOT active)::int AS "Closed recall impact reviews",
      count(DISTINCT "eventId") FILTER(WHERE NOT signed)::int AS "Distinct inventory-linked events awaiting signed closure",
      (SELECT count(*)::int FROM lot_work) AS "Distinct lots with outstanding work",
      (SELECT count(*)::int FROM lot_work WHERE status='RECEIVED') AS "Lots awaiting receipt disposition",
      (SELECT count(*)::int FROM lot_work WHERE "assignmentGap") AS "Lots needing accountable owner",
      (SELECT count(*)::int FROM lot_work WHERE "openImpacts">0) AS "Distinct lots with open recall impacts",
      (SELECT count(*)::int FROM lot_work WHERE "dueOn"<${today}::date) AS "Lots with passed expiry date",
      (SELECT count(*)::int FROM lot_work WHERE "dueOn">=${today}::date AND "dueOn"<=${today}::date+30) AS "Lots expiring within 30 days"
    FROM links
  `);
  return metrics;
}
async function competencyCoverageMetrics(client:Prisma.TransactionClient,organizationId:string,asOf:Date):Promise<Metrics>{
  const [metrics]=await client.$queryRaw<Metrics[]>(Prisma.sql`
    SELECT count(*)::int AS "Required employee-program pairs",
      count(*) FILTER(WHERE status IN ('CURRENT','DUE_SOON'))::int AS "Recorded qualified assessments not marked expired",
      count(*) FILTER(WHERE status='MISSING_INITIAL')::int AS "Initial assessments not recorded",
      count(*) FILTER(WHERE status='EXPIRED')::int AS "Expired qualification decisions",
      count(*) FILTER(WHERE status='CONDITIONAL')::int AS "Conditional decisions",
      count(*) FILTER(WHERE status='NOT_QUALIFIED')::int AS "Not-qualified decisions",
      count(*) FILTER(WHERE overdue)::int AS "Past-due assessment deadlines",
      count(*) FILTER(WHERE "assessmentDueSoon")::int AS "Assessment deadlines within 30 days",
      count(*) FILTER(WHERE "needsAttention")::int AS "Required pairs needing attention"
    FROM (${evaluatedCompetencyRequirementQuery(organizationId,asOf.toISOString().slice(0,10))}) coverage
  `);
  return metrics;
}
async function qaScheduleMetrics(client:Prisma.TransactionClient,organizationId:string,asOf:Date):Promise<Metrics>{
  const today=asOf.toISOString().slice(0,10);
  const [metrics]=await client.$queryRaw<Metrics[]>(Prisma.sql`
    SELECT count(*) FILTER(WHERE kind='OBJECTIVE' AND "dueOn"<${today}::date)::int AS "Overdue unrecorded objective reviews",
      count(*) FILTER(WHERE kind='OBJECTIVE' AND "dueOn"=${today}::date)::int AS "Objective reviews due today and unrecorded",
      count(*) FILTER(WHERE kind='MEASUREMENT' AND "dueOn"<${today}::date)::int AS "Indicators with overdue incomplete measurement windows",
      count(*) FILTER(WHERE kind='MEASUREMENT' AND "dueOn"=${today}::date)::int AS "Indicators with earliest incomplete window due today"
    FROM (${qaScheduleAttentionQuery(organizationId,today)}) schedule
  `);
  return metrics;
}
async function validationMetrics(client:Prisma.TransactionClient,organizationId:string,asOf:Date):Promise<Metrics>{
  const today=asOf.toISOString().slice(0,10);
  const [metrics]=await client.$queryRaw<Metrics[]>(Prisma.sql`
    SELECT count(*) FILTER(WHERE status='DRAFT')::int AS "Draft validation projects",
      count(*) FILTER(WHERE status='IN_PROGRESS')::int AS "In-progress validation projects",
      count(*) FILTER(WHERE "assignmentGap")::int AS "Active projects needing assignment",
      count(*) FILTER(WHERE "dueOn"<${today}::date)::int AS "Overdue active projects",
      count(*) FILTER(WHERE status='DRAFT' AND total=0)::int AS "Draft projects needing criteria",
      count(*) FILTER(WHERE status='IN_PROGRESS' AND (total=0 OR recorded<total))::int AS "In-progress projects with incomplete criteria",
      count(*) FILTER(WHERE failed>0)::int AS "Active projects with failed criteria",
      count(*) FILTER(WHERE status='IN_PROGRESS' AND total>0 AND recorded=total AND failed=0)::int AS "Passing projects awaiting completion"
    FROM (${validationWorkProjection(organizationId)}) v
  `);
  return metrics;
}
async function supplierMetrics(client:Prisma.TransactionClient,organizationId:string,asOf:Date):Promise<Metrics>{
  const today=asOf.toISOString().slice(0,10);
  const [metrics]=await client.$queryRaw<Metrics[]>(Prisma.sql`
    SELECT count(*)::int AS "Active suppliers",
      count(*) FILTER(WHERE "qualificationId" IS NULL)::int AS "Suppliers not assessed",
      count(*) FILTER(WHERE disposition='CONDITIONAL')::int AS "Conditional suppliers",
      count(*) FILTER(WHERE disposition='NOT_QUALIFIED')::int AS "Not-qualified suppliers",
      count(*) FILTER(WHERE "dueOn"<${today}::date)::int AS "Overdue supplier qualification reviews",
      count(*) FILTER(WHERE "dueOn">=${today}::date AND "dueOn"<=${today}::date+30)::int AS "Supplier reviews due within 30 days",
      count(*) FILTER(WHERE "assignmentGap")::int AS "Suppliers needing owner assignment",
      count(*) FILTER(WHERE attention OR "dueOn"<${today}::date)::int AS "Distinct suppliers needing attention"
    FROM (${supplierWorkProjection(organizationId,today)}) w`);
  return metrics;
}
async function accreditationMetrics(client:Prisma.TransactionClient,organizationId:string,asOf:Date):Promise<Metrics>{
  const [metrics]=await client.$queryRaw<Metrics[]>(Prisma.sql`
    SELECT count(*)::int AS "Active-program requirements",
      count(*) FILTER(WHERE "currentEvidenceCount"=0)::int AS "Requirements lacking current available mapped evidence",
      count(*) FILTER(WHERE "latestOutcome" IS DISTINCT FROM 'COMPLIANT')::int AS "Requirements lacking compliant internal assessment",
      count(*) FILTER(WHERE "assignmentGap")::int AS "Requirements needing accountable owner",
      count(*) FILTER(WHERE "nextExpiry"<=${asOf}::timestamptz+interval '30 days')::int AS "Requirements with evidence expiring within 30 days",
      count(*) FILTER(WHERE attention OR "nextExpiry"<=${asOf}::timestamptz+interval '30 days')::int AS "Distinct requirements needing follow-up"
    FROM (${requirementWorkProjection(organizationId,asOf)}) w`);
  return metrics;
}
const readMetrics: Record<ReviewSnapshotSource, (client: Prisma.TransactionClient, organizationId: string, asOf: Date) => Promise<Metrics>> = {
  PT: ptMetrics,
  TRAINING: trainingMetrics,
  EQUIPMENT: equipmentMetrics,
  DOCUMENTS: documentMetrics,
  AUDITS: auditMetrics,
  RISK:riskMetrics,
  QUALITY_CAPA:qualityMetrics,
  INVENTORY_QUALITY:inventoryQualityMetrics,
  COMPETENCY_COVERAGE:competencyCoverageMetrics,
  QA_SCHEDULE:qaScheduleMetrics,
  VALIDATION:validationMetrics,
  SUPPLIERS:supplierMetrics,
  ACCREDITATION:accreditationMetrics,
};

export async function collectReviewSnapshot(client: Prisma.TransactionClient, context: AuthorizationContext, source: ReviewSnapshotSource) {
  if (!readableReviewSnapshotSources(context).includes(source)) throw new Error("Access denied");
  const [clock] = await client.$queryRaw<{ capturedAt: Date }[]>`SELECT CURRENT_TIMESTAMP AS "capturedAt"`;
  return {
    capturedAt: clock.capturedAt.toISOString(),
    metrics: await readMetrics[source](client, context.organizationId, clock.capturedAt),
  };
}
