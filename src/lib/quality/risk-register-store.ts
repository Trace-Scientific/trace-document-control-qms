import {createHash} from "node:crypto";
import {financialCsv} from "../billing/financial-download";
import {riskRegisterPageSize,riskRegisterExportLimit,riskViewCount,riskDueSoonEnd,type RiskRegisterFilters,type RiskRegisterFilter,type RiskRegisterRow,type RiskRegisterCounts,type RiskRegisterView,type RiskRegisterPage} from "./risk-register-scope";
import { Prisma } from "@prisma/client";
import { db } from "../db";
import { assertLinkedQualityClosed, qualitySourceFollowUpJson } from "./source-follow-up-store";
import { QualityFollowUpError } from "./source-follow-up";
import { RiskRegisterError,RiskRegisterExportLimit, type RiskAssessmentInput, type RiskAssessment, type RiskDetail, type RiskDisposition, type RiskSummary, type RiskRegisterStore, type CreateRiskInput, type ReviseRiskInput } from "./risk-register";

function assessmentJson(alias:Prisma.Sql){
  return Prisma.sql`jsonb_build_object('revision',${alias}.revision,'disposition',${alias}.disposition,'likelihood',${alias}.likelihood,'impact',${alias}.impact,
    'score',${alias}.score,'controls',${alias}.controls,'rationale',${alias}.rationale,'ownerUserId',${alias}."ownerUserId",
    'ownerName',concat_ws(' ',owner."firstName",owner."lastName"),'reviewDueAt',to_char(${alias}."reviewDueAt",'YYYY-MM-DD'),
    'recordedAt',${alias}."recordedAt",'recordedByName',concat_ws(' ',recorder."firstName",recorder."lastName"))`;
}
async function summaries(tx:Prisma.TransactionClient,organizationId:string,riskId:string){
  return tx.$queryRaw<RiskSummary[]>(Prisma.sql`
    SELECT r.id,r."riskNumber",r.title,r.process,r.description,${assessmentJson(Prisma.sql`a`)} AS assessment,
      ${qualitySourceFollowUpJson("RISK_RECORD",Prisma.sql`r`,true)} AS "qualityFollowUp"
    FROM "RiskRecord" r JOIN LATERAL(SELECT * FROM "RiskAssessment" a WHERE a."organizationId"=r."organizationId" AND a."riskId"=r.id
      ORDER BY a.revision DESC LIMIT 1) a ON TRUE
    JOIN "User" owner ON owner."organizationId"=a."organizationId" AND owner.id=a."ownerUserId"
    JOIN "User" recorder ON recorder."organizationId"=a."organizationId" AND recorder.id=a."recordedByUserId"
    WHERE r."organizationId"=${organizationId}::uuid AND r.id=${riskId}::uuid
    ORDER BY (a.disposition='RETIRED'),a.score DESC,a."reviewDueAt",r.id
  `);
}
// Register rows project current version metadata only. The narrative and
// full revision history are read exclusively on exact detail.
function registerScope(organizationId:string,userId:string,filter:RiskRegisterFilters){
  const terms=filter.search.trim().split(/\s+/).filter(Boolean);
  return Prisma.sql`
    FROM "RiskRecord" r JOIN LATERAL(SELECT * FROM "RiskAssessment" a
      WHERE a."organizationId"=r."organizationId" AND a."riskId"=r.id ORDER BY a.revision DESC LIMIT 1) a ON TRUE
    JOIN "User" owner ON owner."organizationId"=a."organizationId" AND owner.id=a."ownerUserId"
    WHERE r."organizationId"=${organizationId}::uuid
    ${filter.owner==="MINE"?Prisma.sql`AND a."ownerUserId"=${userId}::uuid`:Prisma.empty}
    ${terms.length?Prisma.sql`AND ${Prisma.join(terms.map(term=>Prisma.sql`strpos(lower(concat_ws(' ',r."riskNumber",r.title,r.process,concat_ws(' ',owner."firstName",owner."lastName"))),lower(${term}))>0`)," AND ")}`:Prisma.empty}
  `;
}
function viewScope(view:RiskRegisterView,asOf:string){
  const current=Prisma.sql`a.disposition<>'RETIRED'`;
  if(view==="ALL")return Prisma.empty;
  if(view==="RETIRED")return Prisma.sql`AND a.disposition='RETIRED'`;
  return Prisma.sql`AND ${current} ${view==="HIGH"?Prisma.sql`AND a.score>=10`:
    view==="OVERDUE"?Prisma.sql`AND a."reviewDueAt"<${asOf}::date`:
    view==="DUE_SOON"?Prisma.sql`AND a."reviewDueAt" BETWEEN ${asOf}::date AND ${riskDueSoonEnd(asOf)}::date`:Prisma.empty}`;
}
async function registerObservation(tx:Prisma.TransactionClient,organizationId:string,userId:string,filter:RiskRegisterFilters,limit:number,offset:number,exporting=false){
  const [{observedAt}]=await tx.$queryRaw<{observedAt:Date}[]>`SELECT CURRENT_TIMESTAMP AS "observedAt"`;
  const asOf=observedAt.toISOString().slice(0,10),through=riskDueSoonEnd(asOf),scope=registerScope(organizationId,userId,filter);
  const [counts]=await tx.$queryRaw<RiskRegisterCounts[]>(Prisma.sql`
    SELECT count(*)::int AS "all",count(*) FILTER(WHERE a.disposition<>'RETIRED')::int AS "current",
      count(*) FILTER(WHERE a.disposition<>'RETIRED' AND a.score>=10)::int AS high,
      count(*) FILTER(WHERE a.disposition<>'RETIRED' AND a."reviewDueAt"<${asOf}::date)::int AS overdue,
      count(*) FILTER(WHERE a.disposition<>'RETIRED' AND a."reviewDueAt" BETWEEN ${asOf}::date AND ${through}::date)::int AS "dueSoon",
      count(*) FILTER(WHERE a.disposition='RETIRED')::int AS retired ${scope}`);
  const total=riskViewCount(counts,filter.view);
  if(exporting&&total>riskRegisterExportLimit)throw new RiskRegisterExportLimit("More than 10,000 risks match. Narrow the register before exporting.");
  const rows=await tx.$queryRaw<RiskRegisterRow[]>(Prisma.sql`
    SELECT r.id,r."riskNumber",r.title,r.process,jsonb_build_object('revision',a.revision,'disposition',a.disposition,
      'likelihood',a.likelihood,'impact',a.impact,'score',a.score,'ownerUserId',a."ownerUserId",
      'ownerName',concat_ws(' ',owner."firstName",owner."lastName"),'reviewDueAt',to_char(a."reviewDueAt",'YYYY-MM-DD'),
      'recordedAt',to_char(a."recordedAt" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) AS assessment,
      ${qualitySourceFollowUpJson("RISK_RECORD",Prisma.sql`r`,true)} AS "qualityFollowUp"
    ${scope} ${viewScope(filter.view,asOf)}
    ORDER BY (a.disposition='RETIRED'),a.score DESC,a."reviewDueAt",r.id LIMIT ${limit} OFFSET ${offset}`);
  return {rows,counts,total,asOf,observedAt:observedAt.toISOString()};
}
export function riskRegisterCsv(rows:RiskRegisterRow[]){
  return financialCsv([["Risk ID","Risk number","Title","Process","Assessment revision","Disposition","Likelihood","Impact","Score",
    "Owner","Review due (UTC)","Recorded at","Quality event","Quality event status","Signed closed"],
    ...rows.map(r=>[r.id,r.riskNumber,r.title,r.process,r.assessment.revision,r.assessment.disposition,r.assessment.likelihood,r.assessment.impact,
      r.assessment.score,r.assessment.ownerName,r.assessment.reviewDueAt,r.assessment.recordedAt,r.qualityFollowUp?.eventNumber,
      r.qualityFollowUp?.status,r.qualityFollowUp?(r.qualityFollowUp.signedClosed?"Yes":"No"):null])]);
}
async function requireOwner(tx:Prisma.TransactionClient,organizationId:string,ownerUserId:string){
  const [owner]=await tx.$queryRaw<{id:string}[]>`SELECT id FROM "User" WHERE "organizationId"=${organizationId}::uuid AND id=${ownerUserId}::uuid AND status='ACTIVE' FOR SHARE`;
  if(!owner)throw new RiskRegisterError("Select an active owner in this laboratory.");
}
async function recordAssessment(tx:Prisma.TransactionClient,organizationId:string,actorUserId:string,riskId:string,revision:number,input:RiskAssessmentInput){
  const [row]=await tx.$queryRaw<{id:string}[]>`INSERT INTO "RiskAssessment"("organizationId","riskId",revision,disposition,likelihood,impact,controls,rationale,
    "ownerUserId","reviewDueAt","recordedByUserId") VALUES (${organizationId}::uuid,${riskId}::uuid,${revision},${input.disposition}::"RiskDisposition",
      ${input.likelihood},${input.impact},${input.controls},${input.rationale},${input.ownerUserId}::uuid,${input.reviewDueAt}::date,${actorUserId}::uuid) RETURNING id`;
  if(!row)throw new RiskRegisterError("Risk assessment could not be recorded.");
  await tx.auditEvent.create({data:{organizationId,actorUserId,action:"RISK_ASSESSMENT_RECORDED",entityType:"RiskRecord",entityId:riskId,reason:input.rationale,
    metadata:{assessmentId:row.id,revision,disposition:input.disposition,likelihood:input.likelihood,impact:input.impact,score:input.likelihood*input.impact,
      ownerUserId:input.ownerUserId,reviewDueAt:input.reviewDueAt}}});
  return {id:riskId,revision};
}
export class PrismaRiskRegisterStore implements RiskRegisterStore {
  list(organizationId:string,userId:string,canManage:boolean,filter:RiskRegisterFilter):Promise<RiskRegisterPage>{
    const {page,...filters}=filter;
    return db.$transaction(async tx=>({...await registerObservation(tx,organizationId,userId,filters,riskRegisterPageSize,(page-1)*riskRegisterPageSize),
      page,pageSize:riskRegisterPageSize,filters,canManage,ownerUserId:filters.owner==="MINE"?userId:null
    }),{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
  }
  options(organizationId:string,canManage:boolean){
    return db.$transaction(async tx=>{
      const owners=canManage?await tx.$queryRaw<{id:string;name:string}[]>`
        SELECT id,concat_ws(' ',"firstName","lastName") AS name FROM "User" WHERE "organizationId"=${organizationId}::uuid AND status='ACTIVE'
        ORDER BY "lastName","firstName",id`:[];
      return {owners,canManage};
    },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
  }
  export(organizationId:string,userId:string,filters:RiskRegisterFilters,reason:string){
    return db.$transaction(async tx=>{
      const observation=await registerObservation(tx,organizationId,userId,filters,riskRegisterExportLimit+1,0,true);
      if(observation.rows.length!==observation.total)throw Error("Risk register export count mismatch");
      const csv=riskRegisterCsv(observation.rows),sha256=createHash("sha256").update(csv).digest("hex");
      await tx.auditEvent.create({data:{organizationId,actorUserId:userId,action:"RISK_REGISTER_EXPORTED",entityType:"Organization",entityId:organizationId,reason,newHash:sha256,
        metadata:{view:filters.view,owner:filters.owner,searchSha256:filters.search?createHash("sha256").update(filters.search).digest("hex"):null,
          rowCount:observation.total,asOf:observation.asOf,observedAt:observation.observedAt,sha256}}});
      return {csv,sha256,rowCount:observation.total};
    },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
  }
  detail(organizationId:string,riskId:string):Promise<RiskDetail|null>{
    return db.$transaction(async tx=>{
      const [risk]=await summaries(tx,organizationId,riskId);
      if(!risk)return null;
      const historyRows=await tx.$queryRaw<{assessment:RiskAssessment}[]>(Prisma.sql`
        SELECT ${assessmentJson(Prisma.sql`a`)} AS assessment FROM "RiskAssessment" a
        JOIN "User" owner ON owner."organizationId"=a."organizationId" AND owner.id=a."ownerUserId"
        JOIN "User" recorder ON recorder."organizationId"=a."organizationId" AND recorder.id=a."recordedByUserId"
        WHERE a."organizationId"=${organizationId}::uuid AND a."riskId"=${riskId}::uuid ORDER BY revision DESC
      `);
      return {...risk,history:historyRows.map(row=>row.assessment)};
    },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
  }
  create(organizationId:string,actorUserId:string,input:CreateRiskInput){
    return db.$transaction(async tx=>{
      await requireOwner(tx,organizationId,input.ownerUserId);
      const [risk]=await tx.$queryRaw<{id:string}[]>`INSERT INTO "RiskRecord"("organizationId","riskNumber",title,process,description,"createdByUserId")
        VALUES (${organizationId}::uuid,${input.riskNumber},${input.title},${input.process},${input.description},${actorUserId}::uuid)
        ON CONFLICT ("organizationId","riskNumber") DO NOTHING RETURNING id`;
      if(!risk)throw new RiskRegisterError("This risk number is already in use.");
      await tx.auditEvent.create({data:{organizationId,actorUserId,action:"RISK_REGISTER_RECORD_CREATED",entityType:"RiskRecord",entityId:risk.id,metadata:{riskNumber:input.riskNumber}}});
      return recordAssessment(tx,organizationId,actorUserId,risk.id,1,{...input,disposition:"OPEN"});
    });
  }
  revise(organizationId:string,actorUserId:string,input:ReviseRiskInput){
    return db.$transaction(async tx=>{
      const [risk]=await tx.$queryRaw<{id:string}[]>`SELECT id FROM "RiskRecord" WHERE "organizationId"=${organizationId}::uuid AND id=${input.riskId}::uuid FOR UPDATE`;
      if(!risk)throw new RiskRegisterError("Risk record unavailable.");
      const [current]=await tx.$queryRaw<{revision:number;disposition:RiskDisposition}[]>`SELECT revision,disposition FROM "RiskAssessment"
        WHERE "organizationId"=${organizationId}::uuid AND "riskId"=${input.riskId}::uuid ORDER BY revision DESC LIMIT 1`;
      if(!current||current.revision!==input.expectedRevision||current.disposition==="RETIRED")throw new RiskRegisterError("Risk assessment changed or is retired; refresh and review it.");
      await requireOwner(tx,organizationId,input.ownerUserId);
      if(input.disposition==="ACCEPTED"||input.disposition==="RETIRED"){
        try{await assertLinkedQualityClosed(tx,organizationId,"RISK_RECORD",input.riskId);}
        catch(error){if(error instanceof QualityFollowUpError)throw new RiskRegisterError(error.message);throw error;}
      }
      return recordAssessment(tx,organizationId,actorUserId,input.riskId,current.revision+1,input);
    });
  }
}
