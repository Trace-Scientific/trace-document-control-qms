import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "../db";
import { materialLotQualityProjection, materialRecallQualityProjection } from "../inventory/quality-follow-up-projections";
import type { QualityEventSeverity } from "./events";
import { PrismaQualityEventSystemIntakeStore } from "./system-intake-store";
import { QualityFollowUpError, type QualityFollowUpCommand, type QualityFollowUpSource, type QualityFollowUpStore, type QualitySourceFollowUp, type QualityFollowUpCandidate } from "./source-follow-up";

type Reader = Prisma.TransactionClient;
type SourceRecord = { title:string; description:string; severity:QualityEventSeverity; active:boolean; ownerUserId:string|null; dueAt:Date|null; createdAt:Date };

async function sourceRecord(client:Reader,organizationId:string,source:QualityFollowUpSource,sourceId:string,lock:boolean) {
  // Lock the originating record before taking an event lock. Source status
  // transitions take that same row lock, so closure and linking cannot race.
  let rows:SourceRecord[];
  if(source==="AUDIT_FINDING") {
    if(lock) await client.$queryRaw`SELECT a.id FROM "Audit" a JOIN "AuditFinding" f
      ON f."organizationId"=a."organizationId" AND f."auditId"=a.id
      WHERE f."organizationId"=${organizationId}::uuid AND f.id=${sourceId}::uuid FOR UPDATE OF a`;
    rows=await client.$queryRaw<SourceRecord[]>(Prisma.sql`
      SELECT 'Audit '||a."auditNumber"||' · finding '||f."findingNumber" AS title, f.description,
        CASE f.severity WHEN 'OBSERVATION' THEN 'LOW' WHEN 'MINOR' THEN 'MEDIUM' WHEN 'MAJOR' THEN 'HIGH' ELSE 'CRITICAL' END AS severity,
        (a.status='IN_PROGRESS' AND f.status IN ('OPEN','UNDER_REVIEW')) AS active,
        NULL::uuid AS "ownerUserId",NULL::date AS "dueAt",f."createdAt"
      FROM "AuditFinding" f JOIN "Audit" a ON a."organizationId"=f."organizationId" AND a.id=f."auditId"
      WHERE f."organizationId"=${organizationId}::uuid AND f.id=${sourceId}::uuid
      ${lock?Prisma.sql`FOR UPDATE OF f`:Prisma.empty}
    `);
  } else if(source==="MANAGEMENT_REVIEW_ACTION") {
    if(lock) await client.$queryRaw`SELECT r.id FROM "ManagementReview" r JOIN "ManagementReviewAction" a
      ON a."organizationId"=r."organizationId" AND a."managementReviewId"=r.id
      WHERE a."organizationId"=${organizationId}::uuid AND a.id=${sourceId}::uuid FOR UPDATE OF r`;
    rows=await client.$queryRaw<SourceRecord[]>(Prisma.sql`
      SELECT 'Management review '||r."reviewNumber"||' · follow-up' AS title, a.description, 'MEDIUM'::text AS severity,
        (r.status IN ('IN_PROGRESS','COMPLETED') AND a.status IN ('OPEN','IN_PROGRESS')) AS active,
        a."ownerUserId",a."dueAt",a."createdAt"
      FROM "ManagementReviewAction" a JOIN "ManagementReview" r ON r."organizationId"=a."organizationId" AND r.id=a."managementReviewId"
      WHERE a."organizationId"=${organizationId}::uuid AND a.id=${sourceId}::uuid
      ${lock?Prisma.sql`FOR UPDATE OF a`:Prisma.empty}
    `);
  } else if(source==="QA_MEASUREMENT"){
    rows=await client.$queryRaw<SourceRecord[]>(Prisma.sql`
      SELECT 'QA indicator '||i."indicatorNumber"||' · '||m.classification AS title,
        'QA measurement '||m.id::text||'; indicator '||i."indicatorNumber"||'; period '||m."periodStart"::text||' to '||m."periodEnd"::text||
        '; classification '||m.classification||'; value '||COALESCE(m.value::text,'unavailable') AS description,
        'MEDIUM'::text AS severity,(m.classification IN ('WARNING','OUTSIDE_LIMIT')) AS active,
        NULL::uuid AS "ownerUserId",NULL::date AS "dueAt",m."createdAt"
      FROM "QaMeasurement" m JOIN "QaIndicator" i ON i."organizationId"=m."organizationId" AND i.id=m."indicatorId"
      WHERE m."organizationId"=${organizationId}::uuid AND m.id=${sourceId}::uuid
      ${lock?Prisma.sql`FOR UPDATE OF m`:Prisma.empty}
    `);
  } else if(source==="PROFICIENCY_TESTING"){
    // Same event lock as score, follow-up and closure transitions.
    if(lock)await client.$queryRaw`SELECT id FROM "ProficiencyTestingEvent" WHERE "organizationId"=${organizationId}::uuid AND id=${sourceId}::uuid FOR UPDATE`;
    rows=await client.$queryRaw<SourceRecord[]>(Prisma.sql`
      SELECT 'Unsatisfactory proficiency testing: '||e."eventCode" AS title,
        'Proficiency testing program '||p."programCode"||', event '||e."eventCode"||' ('||e.id::text||')' AS description,
        'MEDIUM'::text AS severity,(e.status IN ('SCORED','CLOSED') AND COALESCE(s.outcome='UNSATISFACTORY',false)) AS active,
        NULL::uuid AS "ownerUserId",NULL::date AS "dueAt",e."createdAt"
      FROM "ProficiencyTestingEvent" e JOIN "ProficiencyTestingProgram" p ON p."organizationId"=e."organizationId" AND p.id=e."proficiencyTestingProgramId"
      LEFT JOIN "ProficiencyTestingScore" s ON s."organizationId"=e."organizationId" AND s."proficiencyTestingEventId"=e.id
      WHERE e."organizationId"=${organizationId}::uuid AND e.id=${sourceId}::uuid
    `);
  } else if(source==="VALIDATION_RESULT"){
    // The failed result is immutable. The project lock serializes project changes.
    if(lock)await client.$queryRaw`SELECT p.id FROM "ValidationProject" p JOIN "ValidationResult" r
      ON r."organizationId"=p."organizationId" AND r."validationProjectId"=p.id
      WHERE r."organizationId"=${organizationId}::uuid AND r.id=${sourceId}::uuid FOR UPDATE OF p`;
    rows=await client.$queryRaw<SourceRecord[]>(Prisma.sql`
      SELECT 'Validation '||p."projectNumber"||' · failed criterion '||c."criterionCode" AS title,
        'Validation result '||r.id::text||'; project '||p."projectNumber"||'; criterion '||c."criterionCode"||
        '; outcome '||r.outcome::text||'. Refer to the original validation result and acceptance rule.' AS description,
        'MEDIUM'::text AS severity,(r.outcome='FAIL' AND p.status IN ('IN_PROGRESS','CANCELLED')) AS active,
        NULL::uuid AS "ownerUserId",NULL::date AS "dueAt",r."recordedAt" AS "createdAt"
      FROM "ValidationResult" r JOIN "ValidationProject" p ON p."organizationId"=r."organizationId" AND p.id=r."validationProjectId"
      JOIN "ValidationCriterion" c ON c."organizationId"=r."organizationId" AND c.id=r."validationCriterionId" AND c."validationProjectId"=p.id
      WHERE r."organizationId"=${organizationId}::uuid AND r.id=${sourceId}::uuid
      ${lock?Prisma.sql`FOR UPDATE OF r`:Prisma.empty}
    `);
  } else if(source==="EQUIPMENT_SERVICE"){
    rows=await client.$queryRaw<SourceRecord[]>(Prisma.sql`
      SELECT 'Equipment service failure: '||e."equipmentNumber" AS title,
        'Failed service record '||s.id::text||'; equipment '||e."equipmentNumber" AS description,
        'MEDIUM'::text AS severity,(s.outcome='FAILED') AS active,NULL::uuid AS "ownerUserId",NULL::date AS "dueAt",s."createdAt"
      FROM "EquipmentServiceRecord" s JOIN "Equipment" e ON e."organizationId"=s."organizationId" AND e.id=s."equipmentId"
      WHERE s."organizationId"=${organizationId}::uuid AND s.id=${sourceId}::uuid
      ${lock?Prisma.sql`FOR UPDATE OF s`:Prisma.empty}
    `);
  } else if(source==="EQUIPMENT_HOLD"){
    rows=await client.$queryRaw<SourceRecord[]>(Prisma.sql`
      SELECT 'Equipment compliance hold: '||e."equipmentNumber" AS title,
        'Hold '||h.id::text||'; '||h.kind::text||'; due '||h."dueAt"::text AS description,
        'MEDIUM'::text AS severity,(h."clearedAt" IS NULL) AS active,NULL::uuid AS "ownerUserId",NULL::date AS "dueAt",h."detectedAt" AS "createdAt"
      FROM "EquipmentComplianceHold" h JOIN "Equipment" e ON e."organizationId"=h."organizationId" AND e.id=h."equipmentId"
      WHERE h."organizationId"=${organizationId}::uuid AND h.id=${sourceId}::uuid
      ${lock?Prisma.sql`FOR UPDATE OF h`:Prisma.empty}
    `);
  } else if(source==="COMPETENCY_ASSESSMENT"){
    if(lock)await client.$queryRaw`SELECT id FROM "CompetencyAssessment" WHERE "organizationId"=${organizationId}::uuid AND id=${sourceId}::uuid FOR UPDATE`;
    rows=await client.$queryRaw<SourceRecord[]>(Prisma.sql`
      SELECT 'Competency deficiency: '||p.code AS title,
        'Assessment '||a.id::text||'; program '||p.code||'; outcome '||a.outcome::text AS description,
        'MEDIUM'::text AS severity,(a.outcome<>'QUALIFIED' AND NOT EXISTS (SELECT 1 FROM "CompetencyRemediation" r WHERE r."organizationId"=a."organizationId" AND r."assessmentId"=a.id AND r."closedAt" IS NOT NULL)) AS active,
        NULL::uuid AS "ownerUserId",NULL::date AS "dueAt",a."createdAt"
      FROM "CompetencyAssessment" a JOIN "CompetencyProgram" p ON p."organizationId"=a."organizationId" AND p.id=a."programId"
      WHERE a."organizationId"=${organizationId}::uuid AND a.id=${sourceId}::uuid
    `);
  } else if(source==="SUPPLIER_QUALIFICATION"){
    if(lock)await client.$queryRaw`SELECT s.id FROM "Supplier" s JOIN "SupplierQualification" q ON q."organizationId"=s."organizationId" AND q."supplierId"=s.id
      WHERE q."organizationId"=${organizationId}::uuid AND q.id=${sourceId}::uuid FOR UPDATE OF s`;
    rows=await client.$queryRaw<SourceRecord[]>(Prisma.sql`
      SELECT 'Supplier qualification deficiency: '||s."supplierNumber" AS title,
        'Supplier qualification '||q.id::text||'; supplier '||s."supplierNumber"||'; revision '||q.revision||'; disposition '||q.disposition AS description,
        'MEDIUM'::text AS severity,(q.disposition<>'QUALIFIED' AND s.status='ACTIVE' AND NOT EXISTS(SELECT 1 FROM "SupplierQualification" newer
          WHERE newer."organizationId"=q."organizationId" AND newer."supplierId"=q."supplierId" AND newer.revision>q.revision)) AS active,NULL::uuid AS "ownerUserId",NULL::date AS "dueAt",q."createdAt"
      FROM "SupplierQualification" q JOIN "Supplier" s ON s."organizationId"=q."organizationId" AND s.id=q."supplierId"
      WHERE q."organizationId"=${organizationId}::uuid AND q.id=${sourceId}::uuid
      ${lock?Prisma.sql`FOR UPDATE OF q`:Prisma.empty}
    `);
  } else if(source==="MATERIAL_LOT_DISPOSITION"||source==="MATERIAL_RECALL_IMPACT"){
    if(lock&&source==="MATERIAL_LOT_DISPOSITION")await client.$queryRaw`SELECT lot.id FROM "MaterialLot" lot JOIN "MaterialLotStatusChange" change
      ON change."organizationId"=lot."organizationId" AND change."materialLotId"=lot.id
      WHERE change."organizationId"=${organizationId}::uuid AND change.id=${sourceId}::uuid FOR UPDATE OF lot`;
    if(lock&&source==="MATERIAL_RECALL_IMPACT")await client.$queryRaw`SELECT id FROM "MaterialRecallImpact" WHERE "organizationId"=${organizationId}::uuid AND id=${sourceId}::uuid FOR UPDATE`;
    const projection=source==="MATERIAL_LOT_DISPOSITION"?materialLotQualityProjection:materialRecallQualityProjection;
    rows=await client.$queryRaw<SourceRecord[]>(Prisma.sql`
      SELECT s.title,s.detail AS description,'MEDIUM'::text AS severity,s.active,NULL::uuid AS "ownerUserId",NULL::date AS "dueAt",s."occurredAt" AS "createdAt"
      FROM (${projection}) s WHERE s."organizationId"=${organizationId}::uuid AND s.id=${sourceId}::uuid
    `);
  } else {
    // Read current assessment after acquiring its immutable identity lock.
    if(lock) await client.$queryRaw`SELECT id FROM "RiskRecord" WHERE "organizationId"=${organizationId}::uuid AND id=${sourceId}::uuid FOR UPDATE`;
    rows=await client.$queryRaw<SourceRecord[]>(Prisma.sql`
      SELECT 'Risk '||r."riskNumber"||' · '||r.title AS title,
        r.process||': '||r.description||E'\\nCurrent controls: '||a.controls AS description,
        CASE WHEN a.score>=17 THEN 'CRITICAL' WHEN a.score>=10 THEN 'HIGH' WHEN a.score>=5 THEN 'MEDIUM' ELSE 'LOW' END AS severity,
        (a.disposition IN ('OPEN','MITIGATING','MONITORING')) AS active,a."ownerUserId",a."reviewDueAt" AS "dueAt",r."createdAt"
      FROM "RiskRecord" r JOIN LATERAL (SELECT * FROM "RiskAssessment" a WHERE a."organizationId"=r."organizationId"
        AND a."riskId"=r.id ORDER BY a.revision DESC LIMIT 1) a ON TRUE
      WHERE r."organizationId"=${organizationId}::uuid AND r.id=${sourceId}::uuid
    `);
  }
  return rows[0]??null;
}

// Shared correlated projection used by audit, review and risk detail queries.
// Caller supplies only fixed SQL aliases and permission-derived booleans.
export function qualitySourceFollowUpJson(source:QualityFollowUpSource,alias:Prisma.Sql,allowed:boolean) {
  if(!allowed)return Prisma.sql`NULL::jsonb`;
  return Prisma.sql`(
    SELECT jsonb_build_object('eventId',e.id,'eventNumber',e."eventNumber",'status',e.status,'severity',e.severity,
      'signedClosed',e.status='CLOSED' AND EXISTS (SELECT 1 FROM "QualityEventClosure" c WHERE c."organizationId"=e."organizationId" AND c."eventId"=e.id),
      'totalActions',g.total,'openActions',g.open_count,'awaitingEffectiveness',g.awaiting)
    FROM "QualityEventSystemTrigger" t JOIN "QualityEvent" e ON e."organizationId"=t."organizationId" AND e.id=t."eventId"
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS total,count(*) FILTER(WHERE a.status='OPEN')::int AS open_count,
        count(*) FILTER(WHERE a.status='COMPLETED' AND NOT EXISTS (
          SELECT 1 FROM "QualityEffectivenessCheck" c WHERE c."organizationId"=a."organizationId" AND c."eventId"=a."eventId"
            AND c."capaActionId"=a.id AND c.result='PASS'))::int AS awaiting
      FROM "QualityCapaAction" a WHERE a."organizationId"=e."organizationId" AND a."eventId"=e.id
    ) g
    WHERE t."organizationId"=${alias}."organizationId" AND t."sourceSystem"=${source} AND t."sourceKey"=${alias}.id::text
  )`;
}

async function readFollowUp(client:Reader,organizationId:string,source:QualityFollowUpSource,sourceId:string) {
  const [row]=await client.$queryRaw<{followUp:QualitySourceFollowUp|null}[]>(Prisma.sql`
    SELECT ${qualitySourceFollowUpJson(source,Prisma.sql`source`,true)} AS "followUp"
    FROM (SELECT ${organizationId}::uuid AS "organizationId",${sourceId}::uuid AS id) source
  `);
  return row?.followUp??null;
}

export async function linkedQualityClosure(tx:Reader,organizationId:string,source:QualityFollowUpSource,sourceId:string,lock:boolean) {
  const [linked]=await tx.$queryRaw<{status:string;signed:boolean}[]>(Prisma.sql`
    SELECT e.status, EXISTS(SELECT 1 FROM "QualityEventClosure" c WHERE c."organizationId"=e."organizationId" AND c."eventId"=e.id) AS signed
    FROM "QualityEventSystemTrigger" t JOIN "QualityEvent" e ON e."organizationId"=t."organizationId" AND e.id=t."eventId"
    WHERE t."organizationId"=${organizationId}::uuid AND t."sourceSystem"=${source} AND t."sourceKey"=${sourceId.toLowerCase()}
    ${lock?Prisma.sql`FOR UPDATE OF e`:Prisma.empty}
  `);
  return linked ? (linked.status==="CLOSED" && linked.signed ? "SIGNED_CLOSED" : "AWAITING_CLOSURE") : "UNLINKED";
}

export async function assertLinkedQualityClosed(tx:Reader,organizationId:string,source:QualityFollowUpSource,sourceId:string) {
  if(await linkedQualityClosure(tx,organizationId,source,sourceId,true)==="AWAITING_CLOSURE")throw new QualityFollowUpError("The linked quality follow-up must have signed closure before this record can be completed.");
}

export class PrismaQualityFollowUpStore implements QualityFollowUpStore {
  async options(organizationId:string,source:QualityFollowUpSource,sourceId:string,canLink:boolean,query:string) {
    return db.$transaction(async tx=>{
      const record=await sourceRecord(tx,organizationId,source,sourceId,false);
      if(!record)return null;
      const followUp=await readFollowUp(tx,organizationId,source,sourceId);
      const allowed=canLink&&record.active&&!followUp;
      const candidates=allowed?await tx.$queryRaw<QualityFollowUpCandidate[]>`
        SELECT e.id,e."eventNumber",e.summary,e.status,
          e.status='CLOSED' AND c.id IS NOT NULL AS "signedClosed"
        FROM "QualityEvent" e LEFT JOIN "QualityEventClosure" c ON c."organizationId"=e."organizationId" AND c."eventId"=e.id
        WHERE e."organizationId"=${organizationId}::uuid AND (e.status<>'CLOSED' OR c.id IS NOT NULL)
          AND (${query}='' OR position(lower(${query}) in lower(e."eventNumber"||' '||e.summary))>0)
        ORDER BY (e.status='CLOSED'),e."createdAt" DESC,e.id LIMIT 50
      `:[];
      return {followUp,canLink:allowed,candidates};
    },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
  }
  async link(organizationId:string,actorUserId:string,command:QualityFollowUpCommand) {
    return db.$transaction(async tx=>{
      const record=await sourceRecord(tx,organizationId,command.source,command.sourceId,true);
      if(!record)throw new QualityFollowUpError("Source record unavailable.");
      const existing=await readFollowUp(tx,organizationId,command.source,command.sourceId);
      if(existing) {
        if(command.operation==="REUSE"&&existing.eventId!==command.eventId)throw new QualityFollowUpError("This source already has a different quality event. Review the existing link.");
        return {followUp:existing,created:false,linked:false};
      }
      if(!record.active)throw new QualityFollowUpError("Only active source records can initiate quality follow-up.");
      const digest=createHash("sha256").update(JSON.stringify({source:command.source,sourceId:command.sourceId,reason:command.reason,record,severity:command.operation==="CREATE"?command.severity:undefined})).digest("hex");
      let eventId:string,created=false;
      if(command.operation==="REUSE") {
        const [event]=await tx.$queryRaw<{id:string;status:string;signed:boolean}[]>`
          SELECT e.id,e.status,EXISTS(SELECT 1 FROM "QualityEventClosure" c WHERE c."organizationId"=e."organizationId" AND c."eventId"=e.id) AS signed
          FROM "QualityEvent" e WHERE e."organizationId"=${organizationId}::uuid AND e.id=${command.eventId}::uuid FOR UPDATE
        `;
        if(!event || (event.status==="CLOSED"&&!event.signed))throw new QualityFollowUpError("Select an available quality event in this laboratory.");
        eventId=event.id;
        await tx.$executeRaw`INSERT INTO "QualityEventSystemTrigger"("organizationId","sourceSystem","sourceKey","eventId","payloadHash")
          VALUES (${organizationId}::uuid,${command.source},${command.sourceId},${eventId}::uuid,${digest})`;
      } else {
        let ownerUserId=record.ownerUserId;
        if(ownerUserId&&!await tx.user.findFirst({where:{organizationId,id:ownerUserId,status:"ACTIVE"},select:{id:true}}))ownerUserId=null;
        const result=await new PrismaQualityEventSystemIntakeStore().ingestInTransaction(tx,{
          organizationId,sourceSystem:command.source,sourceKey:command.sourceId,payloadHash:digest,reportedByUserId:actorUserId,ownerUserId,
          type:command.source==="EQUIPMENT_SERVICE"||command.source==="EQUIPMENT_HOLD"?"EQUIPMENT_FAILURE":command.source==="COMPETENCY_ASSESSMENT"?"PERSONNEL_EVENT":command.source==="RISK_RECORD"||command.source==="VALIDATION_RESULT"?"DEVIATION":command.source==="PROFICIENCY_TESTING"?"PT_FAILURE":"NONCONFORMANCE",severity:command.severity??record.severity,
          summary:record.title.slice(0,240),description:(`Source ${command.source}: ${record.title}\nReason: ${command.reason}\n${record.description}`).slice(0,5000),
          discoveredAt:new Date(),dueAt:record.dueAt,
        });
        eventId=result.event.id;created=result.created;
      }
      await tx.auditEvent.create({data:{organizationId,actorUserId,action:"QUALITY_EVENT_SOURCE_FOLLOW_UP_LINKED",entityType:"QualityEvent",entityId:eventId,
        reason:command.reason,metadata:{sourceSystem:command.source,sourceKey:command.sourceId,created,payloadHash:digest}}});
      const followUp=await readFollowUp(tx,organizationId,command.source,command.sourceId);
      if(!followUp)throw new QualityFollowUpError("Unable to confirm the source quality link.");
      return {followUp,created,linked:true};
    });
  }
}
