import { Prisma } from "@prisma/client";
import { db } from "../db";
import { materialLotQualityProjection, materialRecallQualityProjection } from "../inventory/quality-follow-up-projections";
import { evaluateAuthorization, type AuthorizationContext } from "../security/authorization";
import { canLinkQualityFollowUp, canReadQualityFollowUp, type QualitySourceFollowUp } from "./source-follow-up";
import { qualitySourceFollowUpJson } from "./source-follow-up-store";

export const operationalSources = ["EQUIPMENT_SERVICE","EQUIPMENT_HOLD","COMPETENCY_ASSESSMENT","SUPPLIER_QUALIFICATION","MATERIAL_LOT_DISPOSITION","MATERIAL_RECALL_IMPACT"] as const;
export type OperationalSource = typeof operationalSources[number];
export const operationalSourceLabels:Record<OperationalSource,string> = {
  EQUIPMENT_SERVICE:"Failed equipment services", EQUIPMENT_HOLD:"Equipment compliance holds",
  COMPETENCY_ASSESSMENT:"Competency deficiencies", SUPPLIER_QUALIFICATION:"Supplier deficiencies",
  MATERIAL_LOT_DISPOSITION:"Adverse lot dispositions", MATERIAL_RECALL_IMPACT:"Recall impact reviews",
};
export type RecallReview={disposition:string|null;reason:string|null;closed:boolean};
type OperationalRow={id:string;title:string;detail:string;occurredAt:Date;active:boolean;followUp:QualitySourceFollowUp|null;recallReview?:RecallReview|null};

// These fixed projections expose only source-module evidence to users with both
// that module's read grant and Quality Events read. Exact IDs support reverse links.
const projections:Record<OperationalSource,Prisma.Sql>={
  EQUIPMENT_SERVICE:Prisma.sql`SELECT s.id,s."organizationId",e."equipmentNumber"||' · '||e.name AS title,
    s.description AS detail,s."servicedAt" AS "occurredAt",true AS active
    FROM "EquipmentServiceRecord" s JOIN "Equipment" e ON e."organizationId"=s."organizationId" AND e.id=s."equipmentId"
    WHERE s.outcome='FAILED'`,
  EQUIPMENT_HOLD:Prisma.sql`SELECT h.id,h."organizationId",e."equipmentNumber"||' · '||e.name AS title,
    h.kind::text||' · due '||h."dueAt"::text AS detail,h."detectedAt" AS "occurredAt",(h."clearedAt" IS NULL) AS active
    FROM "EquipmentComplianceHold" h JOIN "Equipment" e ON e."organizationId"=h."organizationId" AND e.id=h."equipmentId"`,
  COMPETENCY_ASSESSMENT:Prisma.sql`SELECT a.id,a."organizationId",p.code||' · '||p.title AS title,
    a.outcome::text||' · assessment '||a.id::text AS detail,a."assessedAt" AS "occurredAt",
    NOT EXISTS (SELECT 1 FROM "CompetencyRemediation" r WHERE r."organizationId"=a."organizationId" AND r."assessmentId"=a.id AND r."closedAt" IS NOT NULL) AS active
    FROM "CompetencyAssessment" a JOIN "CompetencyProgram" p ON p."organizationId"=a."organizationId" AND p.id=a."programId"
    WHERE a.outcome<>'QUALIFIED'`,
  SUPPLIER_QUALIFICATION:Prisma.sql`SELECT q.id,q."organizationId",s."supplierNumber"||' · '||s.name AS title,
    q.disposition||' · revision '||q.revision||' · '||q.evidence AS detail,q."createdAt" AS "occurredAt",
    (s.status='ACTIVE' AND NOT EXISTS(SELECT 1 FROM "SupplierQualification" newer
      WHERE newer."organizationId"=q."organizationId" AND newer."supplierId"=q."supplierId" AND newer.revision>q.revision)) AS active
    FROM "SupplierQualification" q JOIN "Supplier" s ON s."organizationId"=q."organizationId" AND s.id=q."supplierId"
    WHERE q.disposition<>'QUALIFIED'`,
  MATERIAL_LOT_DISPOSITION:materialLotQualityProjection, MATERIAL_RECALL_IMPACT:materialRecallQualityProjection,
};

export async function listOperationalFollowUp(context:AuthorizationContext,source:OperationalSource|undefined,sourceId:string|undefined,page:number) {
  const allowed=operationalSources.filter(kind=>canReadQualityFollowUp(context,kind));
  if(!allowed.length||source&&!allowed.includes(source))throw new Error("Access denied");
  const selected=source??allowed[0];
  const organizationId=context.organizationId;
  return db.$transaction(async tx=>{
    const counts=await Promise.all(allowed.map(async kind=>{
      const [total]=await tx.$queryRaw<{total:number;unlinked:number;open:number}[]>(Prisma.sql`
        SELECT count(*)::int AS total,count(*) FILTER(WHERE t.id IS NULL AND r.active)::int AS unlinked,
          count(*) FILTER(WHERE t.id IS NOT NULL AND NOT (e.status='CLOSED' AND c.id IS NOT NULL))::int AS open
        FROM (${projections[kind]}) r
        LEFT JOIN "QualityEventSystemTrigger" t ON t."organizationId"=r."organizationId" AND t."sourceSystem"=${kind} AND t."sourceKey"=r.id::text
        LEFT JOIN "QualityEvent" e ON e."organizationId"=t."organizationId" AND e.id=t."eventId"
        LEFT JOIN "QualityEventClosure" c ON c."organizationId"=e."organizationId" AND c."eventId"=e.id
        WHERE r."organizationId"=${organizationId}::uuid AND (r.active OR t.id IS NOT NULL OR ${kind==="MATERIAL_RECALL_IMPACT"})
      `);
      return {source:kind,...total};
    }));
    const [canonical]=await tx.$queryRaw<{linkedEvents:number;pendingEvents:number}[]>(Prisma.sql`
      SELECT count(DISTINCT e.id)::int AS "linkedEvents",
        count(DISTINCT e.id) FILTER(WHERE NOT(e.status='CLOSED' AND c.id IS NOT NULL))::int AS "pendingEvents"
      FROM (
        ${Prisma.join(allowed.map(kind=>Prisma.sql`SELECT t."eventId" FROM (${projections[kind]}) r
          JOIN "QualityEventSystemTrigger" t ON t."organizationId"=r."organizationId" AND t."sourceSystem"=${kind} AND t."sourceKey"=r.id::text
          WHERE r."organizationId"=${organizationId}::uuid`)," UNION ALL ")}
      ) visible JOIN "QualityEvent" e ON e."organizationId"=${organizationId}::uuid AND e.id=visible."eventId"
      LEFT JOIN "QualityEventClosure" c ON c."organizationId"=e."organizationId" AND c."eventId"=e.id
    `);
    const recallReview=selected==="MATERIAL_RECALL_IMPACT"?Prisma.sql`jsonb_build_object(
      'disposition',(SELECT a.disposition FROM "MaterialRecallImpactActionEvent" a WHERE a."organizationId"=r."organizationId"
        AND a."materialRecallImpactId"=r.id AND a.action='DISPOSITION' ORDER BY a."createdAt" DESC,a.id DESC LIMIT 1),
      'reason',(SELECT a.reason FROM "MaterialRecallImpactActionEvent" a WHERE a."organizationId"=r."organizationId"
        AND a."materialRecallImpactId"=r.id AND a.action='DISPOSITION' ORDER BY a."createdAt" DESC,a.id DESC LIMIT 1),
      'closed',NOT r.active)`:Prisma.sql`NULL::jsonb`;
    const rows=await tx.$queryRaw<OperationalRow[]>(Prisma.sql`
      SELECT r.id,r.title,r.detail,r."occurredAt",r.active,${qualitySourceFollowUpJson(selected,Prisma.sql`r`,true)} AS "followUp",${recallReview} AS "recallReview"
      FROM (${projections[selected]}) r
      WHERE r."organizationId"=${organizationId}::uuid AND
        (${sourceId??null}::uuid IS NOT NULL AND r.id=${sourceId??null}::uuid OR
        ${sourceId??null}::uuid IS NULL AND (r.active OR ${selected==="MATERIAL_RECALL_IMPACT"} OR EXISTS (SELECT 1 FROM "QualityEventSystemTrigger" t
          WHERE t."organizationId"=r."organizationId" AND t."sourceSystem"=${selected} AND t."sourceKey"=r.id::text)))
      ORDER BY r."occurredAt" DESC,r.id DESC LIMIT 50 OFFSET ${sourceId?0:(page-1)*50}
    `);
    return {source:selected,counts,canonical,rows,canManageRecall:selected==="MATERIAL_RECALL_IMPACT"&&evaluateAuthorization(context,{organizationId,permission:"inventory.manage"}).allowed,canLink:canLinkQualityFollowUp(context,selected),page};
  },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
}
