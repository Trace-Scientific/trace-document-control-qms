import { Prisma } from "@prisma/client";
import { db } from "../db";
import { assertLinkedQualityClosed, qualitySourceFollowUpJson } from "./source-follow-up-store";
import { QualityFollowUpError } from "./source-follow-up";
import { RiskRegisterError, type RiskAssessmentInput, type RiskAssessment, type RiskDetail, type RiskDisposition, type RiskSummary, type RiskRegisterStore, type CreateRiskInput, type ReviseRiskInput } from "./risk-register";

function assessmentJson(alias:Prisma.Sql){
  return Prisma.sql`jsonb_build_object('revision',${alias}.revision,'disposition',${alias}.disposition,'likelihood',${alias}.likelihood,'impact',${alias}.impact,
    'score',${alias}.score,'controls',${alias}.controls,'rationale',${alias}.rationale,'ownerUserId',${alias}."ownerUserId",
    'ownerName',concat_ws(' ',owner."firstName",owner."lastName"),'reviewDueAt',to_char(${alias}."reviewDueAt",'YYYY-MM-DD'),
    'recordedAt',${alias}."recordedAt",'recordedByName',concat_ws(' ',recorder."firstName",recorder."lastName"))`;
}
async function summaries(tx:Prisma.TransactionClient,organizationId:string,riskId?:string){
  return tx.$queryRaw<RiskSummary[]>(Prisma.sql`
    SELECT r.id,r."riskNumber",r.title,r.process,r.description,${assessmentJson(Prisma.sql`a`)} AS assessment,
      ${qualitySourceFollowUpJson("RISK_RECORD",Prisma.sql`r`,true)} AS "qualityFollowUp"
    FROM "RiskRecord" r JOIN LATERAL(SELECT * FROM "RiskAssessment" a WHERE a."organizationId"=r."organizationId" AND a."riskId"=r.id
      ORDER BY a.revision DESC LIMIT 1) a ON TRUE
    JOIN "User" owner ON owner."organizationId"=a."organizationId" AND owner.id=a."ownerUserId"
    JOIN "User" recorder ON recorder."organizationId"=a."organizationId" AND recorder.id=a."recordedByUserId"
    WHERE r."organizationId"=${organizationId}::uuid ${riskId?Prisma.sql`AND r.id=${riskId}::uuid`:Prisma.empty}
    ORDER BY (a.disposition='RETIRED'),a.score DESC,a."reviewDueAt",r.id
  `);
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
  list(organizationId:string,canManage:boolean){
    return db.$transaction(async tx=>{
      const [risks,owners]=await Promise.all([summaries(tx,organizationId),canManage?tx.$queryRaw<{id:string;name:string}[]>`
        SELECT id,concat_ws(' ',"firstName","lastName") AS name FROM "User" WHERE "organizationId"=${organizationId}::uuid AND status='ACTIVE'
        ORDER BY "lastName","firstName",id`:[]]);
      return {risks,owners,canManage};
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
