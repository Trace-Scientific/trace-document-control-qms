import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "../db";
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

export async function assertLinkedQualityClosed(tx:Reader,organizationId:string,source:QualityFollowUpSource,sourceId:string) {
  const [linked]=await tx.$queryRaw<{status:string;signed:boolean}[]>`
    SELECT e.status, EXISTS(SELECT 1 FROM "QualityEventClosure" c WHERE c."organizationId"=e."organizationId" AND c."eventId"=e.id) AS signed
    FROM "QualityEventSystemTrigger" t JOIN "QualityEvent" e ON e."organizationId"=t."organizationId" AND e.id=t."eventId"
    WHERE t."organizationId"=${organizationId}::uuid AND t."sourceSystem"=${source} AND t."sourceKey"=${sourceId.toLowerCase()}
    FOR UPDATE OF e
  `;
  if(linked && (linked.status!=="CLOSED" || !linked.signed))throw new QualityFollowUpError("The linked quality follow-up must have signed closure before this record can be completed.");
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
      const digest=createHash("sha256").update(JSON.stringify({source:command.source,sourceId:command.sourceId,reason:command.reason,record})).digest("hex");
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
          type:command.source==="RISK_RECORD"?"DEVIATION":"NONCONFORMANCE",severity:record.severity,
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
