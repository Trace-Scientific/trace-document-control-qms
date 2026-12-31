import { currentAuditAssignmentJoin } from "../audits/audit-work-assignment";
import { currentPtAssignmentJoin } from "../laboratory/pt-work-assignment";
import { Prisma } from "@prisma/client";
import { evaluatedCompetencyRequirementQuery } from "../training/competency-requirement-query";
import { qaScheduleAttentionQuery } from "../qa/schedule-attention-query";
import { db } from "../db";
import type { AuthorizationContext } from "../security/authorization";
import { allowedReadinessSources,canCaptureReadiness,requireReadinessSources,readinessPreviewLimit,readinessPageSize,readinessSources,type ReadinessSource,type ReadinessItem,type ReadinessSection } from "./inspection-readiness";

// Fixed, tenant-scoped projections. No patient data, employee names, free-text
// narratives, results, attachment names, or storage locators enter a packet.
type Projection=(org:string,today:string,asOf:Date)=>Prisma.Sql;
const noId=Prisma.sql`NULL::uuid`,noDate=Prisma.sql`NULL::text`;
const projections:Record<ReadinessSource,Projection>={
  DOCUMENTS:(org)=>Prisma.sql`
    SELECT t.id,d.id AS "parentId",${noId} AS "secondaryId",d."documentNumber"||' · '||v."revisionLabel" AS reference,
      'Pending periodic review' AS issue,(t."dueAt" AT TIME ZONE 'UTC')::date::text AS "dueOn",false AS attention
    FROM "DocumentReviewTask" t JOIN "Document" d ON d."organizationId"=t."organizationId" AND d.id=t."documentId"
    JOIN "DocumentVersion" v ON v."organizationId"=d."organizationId" AND v.id=d."currentVersionId" AND v.id=t."documentVersionId"
    WHERE t."organizationId"=${org}::uuid AND t.status='PENDING' AND d."lifecycleState"='ACTIVE' AND v.status='EFFECTIVE'`,
  TRAINING:(org)=>Prisma.sql`
    SELECT a.id,a."courseId",${noId},c.code,'Assigned training',a."dueAt"::text,false
    FROM "TrainingAssignment" a JOIN "TrainingCourse" c ON c."organizationId"=a."organizationId" AND c.id=a."courseId"
    WHERE a."organizationId"=${org}::uuid AND a.status='ASSIGNED'`,
  COMPETENCY_COVERAGE:(org,today)=>Prisma.sql`
    SELECT "programId","employeeId","requirementIds"[1],
      'Program '||"programId"::text||' · employee '||"employeeId"::text,
      CASE status WHEN 'MISSING_INITIAL' THEN 'Initial assessment not recorded'
        WHEN 'NOT_QUALIFIED' THEN 'Latest assessment not qualified'
        WHEN 'CONDITIONAL' THEN 'Latest assessment conditional'
        WHEN 'EXPIRED' THEN 'Recorded qualification expired'
        ELSE CASE WHEN overdue THEN 'Assessment deadline past due' ELSE 'Assessment due within 30 days' END END,
      "dueOn"::text,(overdue OR status IN ('MISSING_INITIAL','NOT_QUALIFIED','CONDITIONAL','EXPIRED'))
    FROM (${evaluatedCompetencyRequirementQuery(org,today)}) coverage WHERE "needsAttention"`,
  COMPETENCY:(org)=>Prisma.sql`
    SELECT a.id,p.id,${noId},p.code,
      CASE WHEN r.id IS NULL THEN 'Deficiency without remediation' ELSE 'Open competency remediation' END,r."dueOn"::text,true
    FROM "CompetencyAssessment" a JOIN "CompetencyProgram" p ON p."organizationId"=a."organizationId" AND p.id=a."programId"
    LEFT JOIN "CompetencyRemediation" r ON r."organizationId"=a."organizationId" AND r."assessmentId"=a.id
    WHERE a."organizationId"=${org}::uuid AND a.outcome<>'QUALIFIED' AND r."closedAt" IS NULL`,
  QUALITY_CAPA:(org)=>Prisma.sql`
    SELECT e.id,e.id,${noId},e."eventNumber",'Open quality event',e."dueAt"::date::text,e.severity IN ('HIGH','CRITICAL')
      FROM "QualityEvent" e WHERE e."organizationId"=${org}::uuid AND e.status<>'CLOSED'
    UNION ALL SELECT a.id,e.id,${noId},e."eventNumber",'Open CAPA action',a."dueAt"::text,e.severity IN ('HIGH','CRITICAL')
      FROM "QualityCapaAction" a JOIN "QualityEvent" e ON e."organizationId"=a."organizationId" AND e.id=a."eventId"
      WHERE a."organizationId"=${org}::uuid AND e.status<>'CLOSED' AND a.status='OPEN'
    UNION ALL SELECT a.id,e.id,${noId},e."eventNumber",'Awaiting passing effectiveness',${noDate},true
      FROM "QualityCapaAction" a JOIN "QualityEvent" e ON e."organizationId"=a."organizationId" AND e.id=a."eventId"
      WHERE a."organizationId"=${org}::uuid AND e.status<>'CLOSED' AND a.status='COMPLETED'
        AND NOT EXISTS (SELECT 1 FROM "QualityEffectivenessCheck" c WHERE c."organizationId"=a."organizationId" AND c."eventId"=a."eventId" AND c."capaActionId"=a.id AND c.result='PASS')`,
  RISK:(org,today)=>Prisma.sql`
    SELECT r.id,r.id,${noId},r."riskNumber",
      CASE WHEN a."reviewDueAt"<${today}::date THEN 'Overdue risk review' ELSE 'High or critical risk under review' END,a."reviewDueAt"::text,a.score>=10
    FROM "RiskRecord" r JOIN LATERAL (SELECT * FROM "RiskAssessment" a WHERE a."organizationId"=r."organizationId" AND a."riskId"=r.id ORDER BY a.revision DESC LIMIT 1) a ON true
    WHERE r."organizationId"=${org}::uuid AND a.disposition<>'RETIRED' AND (a."reviewDueAt"<${today}::date OR a.score>=10 AND a.disposition<>'ACCEPTED')`,
  QA:(org)=>Prisma.sql`
    SELECT m.id,i."planId",i.id,i."indicatorNumber",
      CASE m.classification WHEN 'OUTSIDE_LIMIT' THEN 'Outside-limit measurement review' ELSE 'Warning measurement review' END,${noDate},m.classification='OUTSIDE_LIMIT'
    FROM "QaMeasurement" m JOIN "QaIndicator" i ON i."organizationId"=m."organizationId" AND i.id=m."indicatorId"
    WHERE m."organizationId"=${org}::uuid AND m.classification IN ('WARNING','OUTSIDE_LIMIT')
      AND NOT EXISTS(SELECT 1 FROM "QualityEventSystemTrigger" t JOIN "QualityEvent" e ON e."organizationId"=t."organizationId" AND e.id=t."eventId"
        JOIN "QualityEventClosure" c ON c."organizationId"=e."organizationId" AND c."eventId"=e.id
        WHERE t."organizationId"=m."organizationId" AND t."sourceSystem"='QA_MEASUREMENT' AND t."sourceKey"=m.id::text AND e.status='CLOSED')`,
  QA_SCHEDULE:(org,today)=>Prisma.sql`
    SELECT id,"planId","indicatorId",reference,
      CASE WHEN kind='OBJECTIVE' THEN 'Unrecorded objective review' ELSE 'Incomplete measurement window' END,
      "dueOn"::text,"dueOn"<${today}::date
    FROM (${qaScheduleAttentionQuery(org,today)}) schedule`,
  MANAGEMENT_REVIEW:(org)=>Prisma.sql`
    SELECT a.id,r.id,${noId},r."reviewNumber",'Open review follow-up',(a."dueAt" AT TIME ZONE 'UTC')::date::text,false
    FROM "ManagementReviewAction" a JOIN "ManagementReview" r ON r."organizationId"=a."organizationId" AND r.id=a."managementReviewId"
    WHERE a."organizationId"=${org}::uuid AND r.status IN ('IN_PROGRESS','COMPLETED') AND a.status IN ('OPEN','IN_PROGRESS')`,
  AUDITS:(org)=>Prisma.sql`
    SELECT f.id,a.id,${noId},a."auditNumber"||' · '||f."findingNumber",
      CASE WHEN h.version IS NULL THEN 'Unclosed audit finding — assignment required'
        WHEN assignment_owner.status <> 'ACTIVE' THEN 'Unclosed audit finding — reassignment required' ELSE 'Unclosed audit finding' END,
      h."dueOn"::text,(h.version IS NULL OR assignment_owner.status <> 'ACTIVE' OR f.severity IN ('MAJOR','CRITICAL'))
    FROM "AuditFinding" f JOIN "Audit" a ON a."organizationId"=f."organizationId" AND a.id=f."auditId"
    ${currentAuditAssignmentJoin(Prisma.sql`a`,Prisma.sql`f.id`)}
    WHERE f."organizationId"=${org}::uuid AND a.status<>'CANCELLED' AND f.status<>'CLOSED'`,
  ACCREDITATION:(org,_today,asOf)=>Prisma.sql`
    SELECT r.id,p.id,${noId},p."programCode"||' · '||r."requirementCode",
      CASE WHEN NOT available.present THEN 'No current available mapped evidence' ELSE 'Internal assessment not compliant' END,${noDate},true
    FROM "AccreditationRequirement" r JOIN "AccreditationProgram" p ON p."organizationId"=r."organizationId" AND p.id=r."accreditationProgramId"
    LEFT JOIN LATERAL(SELECT a.outcome FROM "RequirementAssessment" a WHERE a."organizationId"=r."organizationId" AND a."accreditationRequirementId"=r.id ORDER BY a."assessedAt" DESC,a.id DESC LIMIT 1) assessment ON true
    CROSS JOIN LATERAL (SELECT EXISTS(SELECT 1 FROM "RequirementEvidence" m JOIN "FileObject" f ON f."organizationId"=m."organizationId" AND f.id=m."evidenceFileId"
      WHERE m."organizationId"=r."organizationId" AND m."accreditationRequirementId"=r.id AND f.status='AVAILABLE'
        AND (m."effectiveAt" IS NULL OR m."effectiveAt"<=${asOf}) AND (m."expiresAt" IS NULL OR m."expiresAt">=${asOf})) AS present) available
    WHERE r."organizationId"=${org}::uuid AND p.status='ACTIVE' AND (NOT available.present OR assessment.outcome IS DISTINCT FROM 'COMPLIANT')`,
  PT:(org)=>Prisma.sql`
    SELECT e.id,e.id,${noId},p."programCode"||' · '||e."eventCode",
      CASE WHEN h.version IS NULL THEN 'PT event — assignment required'
        WHEN assignment_owner.status<>'ACTIVE' THEN 'PT event — owner unavailable'
        WHEN e.status IN ('SCHEDULED','OPEN') AND COALESCE(h."dueAt",e."dueAt") IS NULL THEN 'PT submission deadline not recorded'
        WHEN e.status IN ('SCHEDULED','OPEN') THEN 'Awaiting PT submission' WHEN e.status='SUBMITTED' THEN 'Awaiting provider score'
        WHEN s.outcome='UNSATISFACTORY' THEN 'Unsatisfactory PT awaiting closure' ELSE 'Scored PT awaiting closure' END,
      CASE WHEN e.status IN ('SCHEDULED','OPEN') THEN (COALESCE(h."dueAt",e."dueAt") AT TIME ZONE 'UTC')::date::text ELSE NULL END,
      e.status='SCORED' OR h.version IS NULL OR assignment_owner.status<>'ACTIVE' OR (e.status IN ('SCHEDULED','OPEN') AND COALESCE(h."dueAt",e."dueAt") IS NULL)
    FROM "ProficiencyTestingEvent" e JOIN "ProficiencyTestingProgram" p ON p."organizationId"=e."organizationId" AND p.id=e."proficiencyTestingProgramId"
    LEFT JOIN "ProficiencyTestingScore" s ON s."organizationId"=e."organizationId" AND s."proficiencyTestingEventId"=e.id
    ${currentPtAssignmentJoin(Prisma.sql`e`)}
    WHERE e."organizationId"=${org}::uuid AND e.status NOT IN ('CLOSED','CANCELLED')`,
  VALIDATION:(org)=>Prisma.sql`
    SELECT p.id,p.id,${noId},p."projectNumber",
      CASE WHEN results.failed>0 THEN 'Failed validation criterion' ELSE 'Incomplete acceptance criteria' END,${noDate},results.failed>0
    FROM "ValidationProject" p CROSS JOIN LATERAL (
      SELECT count(c.id)::int AS total,count(r.id)::int AS recorded,count(r.id) FILTER(WHERE r.outcome='FAIL')::int AS failed
      FROM "ValidationCriterion" c LEFT JOIN "ValidationResult" r ON r."organizationId"=c."organizationId" AND r."validationCriterionId"=c.id AND r."validationProjectId"=c."validationProjectId"
      WHERE c."organizationId"=p."organizationId" AND c."validationProjectId"=p.id) results
    WHERE p."organizationId"=${org}::uuid AND p.status='IN_PROGRESS' AND (results.total=0 OR results.recorded<results.total OR results.failed>0)`,
  EQUIPMENT:(org,today)=>Prisma.sql`
    SELECT h.id,e.id,${noId},e."equipmentNumber",'Uncleared equipment compliance hold',h."dueAt"::text,true
    FROM "EquipmentComplianceHold" h JOIN "Equipment" e ON e."organizationId"=h."organizationId" AND e.id=h."equipmentId"
    WHERE h."organizationId"=${org}::uuid AND h."clearedAt" IS NULL
    UNION ALL
    SELECT e.id,e.id,${noId},e."equipmentNumber",'Required calibration missing or overdue',e."nextCalibrationDueAt"::text,true
    FROM "Equipment" e WHERE e."organizationId"=${org}::uuid AND e.status='ACTIVE' AND e."calibrationRequired" AND (e."nextCalibrationDueAt" IS NULL OR e."nextCalibrationDueAt"<${today}::date)
      AND NOT EXISTS (SELECT 1 FROM "EquipmentComplianceHold" h WHERE h."organizationId"=e."organizationId" AND h."equipmentId"=e.id AND h.kind='CALIBRATION_OVERDUE' AND h."clearedAt" IS NULL)
    UNION ALL
    SELECT e.id,e.id,${noId},e."equipmentNumber",'Required maintenance missing or overdue',e."nextMaintenanceDueAt"::text,true
    FROM "Equipment" e WHERE e."organizationId"=${org}::uuid AND e.status='ACTIVE' AND e."maintenanceRequired" AND (e."nextMaintenanceDueAt" IS NULL OR e."nextMaintenanceDueAt"<${today}::date)
      AND NOT EXISTS (SELECT 1 FROM "EquipmentComplianceHold" h WHERE h."organizationId"=e."organizationId" AND h."equipmentId"=e.id AND h.kind='MAINTENANCE_OVERDUE' AND h."clearedAt" IS NULL)`,
  INVENTORY_QUALITY:(org)=>Prisma.sql`
    SELECT lot.id,lot.id,${noId},m."materialNumber"||' · '||lot."lotNumber",
      CASE WHEN material_lot_quality_closure_pending(lot."organizationId",lot.id) THEN 'Quarantine · linked signed closure pending' ELSE 'Quarantine awaiting disposition' END,${noDate},true
    FROM "MaterialLot" lot JOIN "Material" m ON m."organizationId"=lot."organizationId" AND m.id=lot."materialId"
    WHERE lot."organizationId"=${org}::uuid AND lot.status='QUARANTINED'
    UNION ALL SELECT i.id,r.id,lot.id,r."externalReference"||' · '||lot."lotNumber",'Open recall impact',${noDate},true
    FROM "MaterialRecallImpact" i JOIN "MaterialRecall" r ON r."organizationId"=i."organizationId" AND r.id=i."materialRecallId"
    JOIN "MaterialLot" lot ON lot."organizationId"=i."organizationId" AND lot.id=i."materialLotId"
    WHERE i."organizationId"=${org}::uuid AND NOT EXISTS(SELECT 1 FROM "MaterialRecallImpactActionEvent" a WHERE a."organizationId"=i."organizationId" AND a."materialRecallImpactId"=i.id AND a.action='CLOSURE')`,
  PERSONNEL:(org,today)=>Prisma.sql`
    SELECT c.id,e.id,${noId},'Credential record · '||c.id::text,
      CASE WHEN c."expiresAt"<${today}::date THEN 'Expired credential' ELSE 'Expiring credential' END,c."expiresAt"::text,c."expiresAt"<${today}::date
    FROM "EmployeeCredential" c JOIN "Employee" e ON e."organizationId"=c."organizationId" AND e.id=c."employeeId"
    WHERE c."organizationId"=${org}::uuid AND e.status='ACTIVE' AND (c."issuedAt" IS NULL OR c."issuedAt"<=${today}::date)
      AND c."expiresAt"<=${today}::date+30
      AND NOT EXISTS(SELECT 1 FROM "EmployeeCredential" n WHERE n."organizationId"=c."organizationId" AND n."renewsId"=c.id)
    UNION ALL
    SELECT q.id,e.id,${noId},'Qualification record · '||q.id::text,
      CASE WHEN q."expiresAt"<${today}::date THEN 'Expired qualification' ELSE 'Expiring qualification' END,q."expiresAt"::text,q."expiresAt"<${today}::date
    FROM "EmployeeQualification" q JOIN "Employee" e ON e."organizationId"=q."organizationId" AND e.id=q."employeeId"
    WHERE q."organizationId"=${org}::uuid AND e.status='ACTIVE' AND q."qualifiedAt"<=${today}::date AND q."expiresAt"<=${today}::date+30
      AND NOT EXISTS(SELECT 1 FROM "EmployeeQualification" n WHERE n."organizationId"=q."organizationId" AND n."renewsId"=q.id)`,
  SUPPLIERS:(org,today)=>Prisma.sql`
    SELECT s.id,q.id,${noId},s."supplierNumber",CASE WHEN q.id IS NULL THEN 'Supplier not assessed'
      WHEN q."reviewDueOn"<${today}::date THEN 'Overdue qualification review' ELSE 'Supplier qualification deficiency' END,q."reviewDueOn"::text,
      COALESCE(q.disposition='NOT_QUALIFIED',false)
    FROM "Supplier" s LEFT JOIN LATERAL (SELECT * FROM "SupplierQualification" q WHERE q."organizationId"=s."organizationId" AND q."supplierId"=s.id ORDER BY q.revision DESC LIMIT 1) q ON true
    WHERE s."organizationId"=${org}::uuid AND s.status='ACTIVE' AND (q.id IS NULL OR q.disposition<>'QUALIFIED' OR q."reviewDueOn"<${today}::date)`,
};
type Reader=Prisma.TransactionClient;
export async function captureReadinessSections(tx:Reader,context:AuthorizationContext,selected:readonly ReadinessSource[],asOf:Date,limit:number,offset=0){
  requireReadinessSources(context,selected);
  const today=asOf.toISOString().slice(0,10);
  const ordered=readinessSources.filter(source=>selected.includes(source));
  const result:ReadinessSection[]=[];
  // Execute sequentially in the same repeatable-read transaction. Each
  // projection and its aggregates describe the exact same snapshot.
  for(const source of ordered){
    const q=projections[source](context.organizationId,today,asOf);
    const [value]=await tx.$queryRaw<{total:number;overdue:number;byIssue:{issue:string;count:number}[];items:ReadinessItem[]}[]>(Prisma.sql`
      WITH entries(id,"parentId","secondaryId",reference,issue,"dueOn",attention) AS MATERIALIZED (${q}),
      issue_counts AS (SELECT issue,count(*)::int AS count FROM entries GROUP BY issue),
      visible AS (
        SELECT id,"parentId","secondaryId",left(reference,300) AS reference,issue,"dueOn",attention FROM entries
        ORDER BY COALESCE("dueOn"<${today},false) DESC,attention DESC,"dueOn" ASC NULLS LAST,id,issue,"parentId","secondaryId" LIMIT ${limit} OFFSET ${offset})
      SELECT (SELECT count(*)::int FROM entries) AS total,
        (SELECT count(*)::int FROM entries WHERE "dueOn"<${today}) AS overdue,
        COALESCE((SELECT jsonb_agg(to_jsonb(g) ORDER BY issue) FROM issue_counts g),'[]'::jsonb) AS "byIssue",
        COALESCE((SELECT jsonb_agg(to_jsonb(v) ORDER BY COALESCE(v."dueOn"<${today},false) DESC,v.attention DESC,v."dueOn" ASC NULLS LAST,v.id,v.issue,v."parentId",v."secondaryId") FROM visible v),'[]'::jsonb) AS items
    `);
    result.push({source,...value});
  }
  return result;
}
export async function listInspectionReadiness(context:AuthorizationContext,source?:ReadinessSource,page=1){
  const selected=source?[source]:allowedReadinessSources(context);
  requireReadinessSources(context,selected);
  if(!Number.isInteger(page)||page<1||page>10000||!source&&page!==1)throw new Error("Invalid readiness page");
  return db.$transaction(async tx=>{
    const [clock]=await tx.$queryRaw<{asOf:Date}[]>`SELECT CURRENT_TIMESTAMP AS "asOf"`;
    return {asOf:clock.asOf.toISOString(),sections:await captureReadinessSections(tx,context,selected,clock.asOf,source?readinessPageSize:readinessPreviewLimit,source?(page-1)*readinessPageSize:0),canCapture:canCaptureReadiness(context),page};
  },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,timeout:30000});
}
