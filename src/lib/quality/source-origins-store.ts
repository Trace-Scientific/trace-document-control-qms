import { Prisma } from "@prisma/client";
import type { QualityFollowUpSource } from "./source-follow-up";
import type { QualitySourceOrigin } from "./source-origins";

// Only permission-filtered source types are queried. All joins use the same
// tenant and exact immutable source key; no labels are taken from client data.
const queries:Record<QualityFollowUpSource,Prisma.Sql>={
  AUDIT_FINDING:Prisma.sql`SELECT l."sourceSystem" AS source,f.id AS "sourceId",a.id AS "parentId",NULL::uuid AS "secondaryId",
    'Audit '||a."auditNumber"||' · finding '||f."findingNumber" AS label FROM links l
    JOIN "AuditFinding" f ON f."organizationId"=l."organizationId" AND f.id::text=l."sourceKey"
    JOIN "Audit" a ON a."organizationId"=f."organizationId" AND a.id=f."auditId" WHERE l."sourceSystem"='AUDIT_FINDING'`,
  MANAGEMENT_REVIEW_ACTION:Prisma.sql`SELECT l."sourceSystem",a.id,r.id,NULL::uuid,
    'Management review '||r."reviewNumber"||' · action '||left(a.description,100) FROM links l
    JOIN "ManagementReviewAction" a ON a."organizationId"=l."organizationId" AND a.id::text=l."sourceKey"
    JOIN "ManagementReview" r ON r."organizationId"=a."organizationId" AND r.id=a."managementReviewId" WHERE l."sourceSystem"='MANAGEMENT_REVIEW_ACTION'`,
  RISK_RECORD:Prisma.sql`SELECT l."sourceSystem",r.id,r.id,NULL::uuid,'Risk '||r."riskNumber"||' · '||r.title FROM links l
    JOIN "RiskRecord" r ON r."organizationId"=l."organizationId" AND r.id::text=l."sourceKey" WHERE l."sourceSystem"='RISK_RECORD'`,
  QA_MEASUREMENT:Prisma.sql`SELECT l."sourceSystem",m.id,i."planId",i.id,
    'QA indicator '||i."indicatorNumber"||' · '||m."periodStart"::text||' to '||m."periodEnd"::text FROM links l
    JOIN "QaMeasurement" m ON m."organizationId"=l."organizationId" AND m.id::text=l."sourceKey"
    JOIN "QaIndicator" i ON i."organizationId"=m."organizationId" AND i.id=m."indicatorId" WHERE l."sourceSystem"='QA_MEASUREMENT'`,
  PROFICIENCY_TESTING:Prisma.sql`SELECT l."sourceSystem",e.id,e.id,NULL::uuid,'PT '||p."programCode"||' · '||e."eventCode" FROM links l
    JOIN "ProficiencyTestingEvent" e ON e."organizationId"=l."organizationId" AND e.id::text=l."sourceKey"
    JOIN "ProficiencyTestingProgram" p ON p."organizationId"=e."organizationId" AND p.id=e."proficiencyTestingProgramId" WHERE l."sourceSystem"='PROFICIENCY_TESTING'`,
  VALIDATION_RESULT:Prisma.sql`SELECT l."sourceSystem",r.id,p.id,c.id,'Validation '||p."projectNumber"||' · criterion '||c."criterionCode" FROM links l
    JOIN "ValidationResult" r ON r."organizationId"=l."organizationId" AND r.id::text=l."sourceKey"
    JOIN "ValidationProject" p ON p."organizationId"=r."organizationId" AND p.id=r."validationProjectId"
    JOIN "ValidationCriterion" c ON c."organizationId"=r."organizationId" AND c.id=r."validationCriterionId" AND c."validationProjectId"=p.id
    WHERE l."sourceSystem"='VALIDATION_RESULT'`,
  EQUIPMENT_SERVICE:Prisma.sql`SELECT l."sourceSystem",s.id,e.id,NULL::uuid,'Equipment '||e."equipmentNumber"||' · failed service' FROM links l
    JOIN "EquipmentServiceRecord" s ON s."organizationId"=l."organizationId" AND s.id::text=l."sourceKey"
    JOIN "Equipment" e ON e."organizationId"=s."organizationId" AND e.id=s."equipmentId" WHERE l."sourceSystem"='EQUIPMENT_SERVICE'`,
  EQUIPMENT_HOLD:Prisma.sql`SELECT l."sourceSystem",h.id,e.id,NULL::uuid,'Equipment '||e."equipmentNumber"||' · '||h.kind::text FROM links l
    JOIN "EquipmentComplianceHold" h ON h."organizationId"=l."organizationId" AND h.id::text=l."sourceKey"
    JOIN "Equipment" e ON e."organizationId"=h."organizationId" AND e.id=h."equipmentId" WHERE l."sourceSystem"='EQUIPMENT_HOLD'`,
  COMPETENCY_ASSESSMENT:Prisma.sql`SELECT l."sourceSystem",a.id,p.id,NULL::uuid,'Competency '||p.code||' · '||a.outcome::text FROM links l
    JOIN "CompetencyAssessment" a ON a."organizationId"=l."organizationId" AND a.id::text=l."sourceKey"
    JOIN "CompetencyProgram" p ON p."organizationId"=a."organizationId" AND p.id=a."programId" WHERE l."sourceSystem"='COMPETENCY_ASSESSMENT'`,
  SUPPLIER_QUALIFICATION:Prisma.sql`SELECT l."sourceSystem",q.id,s.id,NULL::uuid,'Supplier '||s."supplierNumber"||' · qualification '||q.revision FROM links l
    JOIN "SupplierQualification" q ON q."organizationId"=l."organizationId" AND q.id::text=l."sourceKey"
    JOIN "Supplier" s ON s."organizationId"=q."organizationId" AND s.id=q."supplierId" WHERE l."sourceSystem"='SUPPLIER_QUALIFICATION'`,

  MATERIAL_LOT_DISPOSITION:Prisma.sql`SELECT l."sourceSystem",c.id,lot.id,NULL::uuid,'Lot '||lot."lotNumber"||' · '||c."toStatus"::text FROM links l
    JOIN "MaterialLotStatusChange" c ON c."organizationId"=l."organizationId" AND c.id::text=l."sourceKey"
    JOIN "MaterialLot" lot ON lot."organizationId"=c."organizationId" AND lot.id=c."materialLotId" WHERE l."sourceSystem"='MATERIAL_LOT_DISPOSITION'`,
  MATERIAL_RECALL_IMPACT:Prisma.sql`SELECT l."sourceSystem",i.id,r.id,i."materialLotId",'Recall '||r."externalReference"||' · lot '||lot."lotNumber" FROM links l
    JOIN "MaterialRecallImpact" i ON i."organizationId"=l."organizationId" AND i.id::text=l."sourceKey"
    JOIN "MaterialRecall" r ON r."organizationId"=i."organizationId" AND r.id=i."materialRecallId"
    JOIN "MaterialLot" lot ON lot."organizationId"=i."organizationId" AND lot.id=i."materialLotId" WHERE l."sourceSystem"='MATERIAL_RECALL_IMPACT'`,
};
export async function listQualitySourceOrigins(tx:Prisma.TransactionClient,organizationId:string,eventId:string,allowed:readonly QualityFollowUpSource[]){
  if(!allowed.length)return [];
  // Column aliases on the enclosing CTE are independent of the allowed set.
  return tx.$queryRaw<QualitySourceOrigin[]>(Prisma.sql`
    WITH links AS (
      SELECT "organizationId","sourceSystem","sourceKey" FROM "QualityEventSystemTrigger"
      WHERE "organizationId"=${organizationId}::uuid AND "eventId"=${eventId}::uuid AND "sourceSystem" IN (${Prisma.join(allowed)})
    ), origins(source,"sourceId","parentId","secondaryId",label) AS (
      ${Prisma.join(allowed.map(source=>queries[source])," UNION ALL ")}
    )
    SELECT * FROM origins ORDER BY source,label,"sourceId"
  `);
}
