import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requirePlatformAuthorization,type PlatformAuthorizationContext } from "./authorization";
import { LocalReconciliationNotFound } from "./quickbooks-local-reconciliation";
import { SubscriptionConflictError,SubscriptionValidationError,writePlatformAudit } from "./subscriptions";
import type { StatementRow } from "./quickbooks-statement-comparison";

export const evidenceHash=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const caseScopeFields={connectionId:z.string().uuid(),customerAccountId:z.string().uuid(),sourceKind:z.enum(["STATEMENT_EXCEPTION","CUSTOMER_EXPORT","INVOICE_EXPORT"]),
  sourceId:z.string().uuid(),ordinal:z.number().int().min(0).max(6000)};
export type CaseScope=z.infer<z.ZodObject<typeof caseScopeFields>>;
const priority=z.enum(["NORMAL","HIGH","URGENT"]);
const actions=z.enum(["ASSIGN","REASSIGN","FOLLOW_UP","ESCALATE","ACKNOWLEDGE","REOPEN"]);
export const caseMutation=z.object({...caseScopeFields,action:actions,expectedSequence:z.number().int().min(0).max(2147483646),
  sourceDigest:z.string().regex(/^[a-f0-9]{64}$/),submissionKey:z.string().uuid(),ownerIdentityId:z.string().uuid(),ownerMembershipId:z.string().uuid(),
  priority,dueAt:z.iso.datetime().nullable(),reason:z.string().trim().min(1).max(1000)}).strict()
  .refine(v=>(v.sourceKind!=="STATEMENT_EXCEPTION")===(v.ordinal===0));
export type CaseMutation=z.infer<typeof caseMutation>;
export const caseRead=z.object({connectionId:z.string().uuid(),customerAccountId:z.string().uuid().optional(),mode:z.enum(["detail","register","owners"]),
  sourceKind:caseScopeFields.sourceKind.optional(),sourceId:caseScopeFields.sourceId.optional(),ordinal:z.coerce.number().int().min(0).max(6000).optional(),
  before:z.coerce.number().int().positive().max(2147483647).optional(),page:z.coerce.number().int().min(1).max(200).default(1),
  view:z.enum(["all","open","mine","overdue","escalated","acknowledged"]).default("open"),format:z.literal("csv").optional()}).strict();
type CaseRead=z.infer<typeof caseRead>;
export type CaseEvent={id:string;sequence:number;sourceDigest:string;action:z.infer<typeof actions>;state:"OPEN"|"ACKNOWLEDGED";
  ownerIdentityId:string;ownerMembershipId:string;priority:z.infer<typeof priority>;dueAt:Date|null;reason:string;actorIdentityId:string;actorMembershipId:string;recordedAt:Date};
type CaseSource={active:boolean;flags:string[];state:string;sourceDigest:string;label:string;row:StatementRow|null;comparisonDigest:string|null;mappingDigest:string|null;
  reviewId:string|null;reviewAction:string|null};
export function requireAccountingRead(c:PlatformAuthorizationContext){requirePlatformAuthorization(c,{permission:"platform.subscription.read"});}
export function requireAccountingManage(c:PlatformAuthorizationContext){requireAccountingRead(c);requirePlatformAuthorization(c,{permission:"platform.subscription.manage"});}
export async function requireCaseSandbox(tx:Prisma.TransactionClient,connectionId:string,customer?:string){
  const rows=await tx.$queryRaw<{id:string}[]>(Prisma.sql`
    SELECT "id" FROM "CommercialAccountingConnection" WHERE "id"=${connectionId}::uuid AND "provider"='QUICKBOOKS_ONLINE' AND "environment"='SANDBOX'
    ${customer?Prisma.sql`AND EXISTS(SELECT 1 FROM "CustomerAccount" WHERE "id"=${customer}::uuid)`:Prisma.empty}`);
  if(!rows.length)throw new LocalReconciliationNotFound("Sandbox accounting case scope unavailable");
}
export async function lockCaseCustomer(tx:Prisma.TransactionClient,customer:string){await tx.$queryRaw`SELECT "id" FROM "CustomerAccount" WHERE "id"=${customer}::uuid FOR UPDATE`;}
export async function readCaseSource(tx:Prisma.TransactionClient,s:CaseScope):Promise<CaseSource>{
  await requireCaseSandbox(tx,s.connectionId,s.customerAccountId);
  if((s.sourceKind!=="STATEMENT_EXCEPTION")!==(s.ordinal===0))throw new LocalReconciliationNotFound("Accounting case source unavailable");
  if(s.sourceKind==="STATEMENT_EXCEPTION"){
    const [source]=await tx.$queryRaw<{label:string;comparisonDigest:string;mappingDigest:string|null;row:StatementRow|null;reviewId:string|null;reviewAction:string|null}[]>`
      SELECT s."sourceLabel" AS label,s."comparisonDigest",s."result"->>'mappingDigest' AS "mappingDigest",s."result"->'rows'->(${s.ordinal}::integer-1) AS row,
        rv."id" AS "reviewId",rv."action" AS "reviewAction"
      FROM "CommercialAccountingStatementComparison" s LEFT JOIN LATERAL (
        SELECT "id","action" FROM "CommercialAccountingStatementReview" WHERE "comparisonId"=s."id" AND "rowOrdinal"=${s.ordinal}
        ORDER BY "sequence" DESC LIMIT 1) rv ON true
      WHERE s."id"=${s.sourceId}::uuid AND s."connectionId"=${s.connectionId}::uuid AND s."customerAccountId"=${s.customerAccountId}::uuid`;
    if(!source?.row?.flags.length)throw new LocalReconciliationNotFound("Statement exception unavailable");
    const result={...source,active:true,flags:source.row.flags,state:source.reviewAction??"OPEN"};
    return {...result,sourceDigest:evidenceHash([s.connectionId,s.customerAccountId,s.sourceKind,s.sourceId,s.ordinal,result])};
  }
  if(s.sourceKind==="INVOICE_EXPORT"){
    const [job]=await tx.$queryRaw<{jobId:string;invoiceId:string;invoiceNumber:string;status:string;flags:string[];liveFactsDigest:string}[]>`
      SELECT "jobId","invoiceId","invoiceNumber","status",flags,
        accounting_remediation_live_digest("connectionId","customerAccountId",'INVOICE_EXPORT',"jobId") AS "liveFactsDigest"
      FROM "CommercialAccountingInvoiceExportCaseSource" WHERE "jobId"=${s.sourceId}::uuid
        AND "connectionId"=${s.connectionId}::uuid AND "customerAccountId"=${s.customerAccountId}::uuid`;
    if(!job)throw new LocalReconciliationNotFound("Invoice accounting export unavailable");
    return {active:job.flags.length>0,flags:job.flags,state:job.status,
      sourceDigest:evidenceHash([s.connectionId,s.customerAccountId,s.sourceKind,job]),
      label:"Invoice export · "+job.invoiceNumber,row:null,comparisonDigest:null,mappingDigest:null,reviewId:null,reviewAction:null};
  }
  const [job]=await tx.$queryRaw<{id:string;status:string;attemptCount:number;updatedAt:Date;leaseExpiresAt:Date|null;mapped:boolean;expired:boolean}[]>`
    SELECT j."id",j."status",j."attemptCount",j."updatedAt",j."leaseExpiresAt",m."customerAccountId" IS NOT NULL AS mapped,
      COALESCE(j."status"='PROCESSING' AND j."leaseExpiresAt"<=CURRENT_TIMESTAMP,false) AS expired
    FROM "CommercialAccountingSyncJob" j LEFT JOIN "CommercialAccountingCustomerMap" m ON m."connectionId"=j."connectionId" AND m."customerAccountId"=${s.customerAccountId}::uuid
    WHERE j."id"=${s.sourceId}::uuid AND j."connectionId"=${s.connectionId}::uuid AND j."operation"='CUSTOMER_EXPORT' AND j."sourceKey"=${s.customerAccountId}`;
  if(!job)throw new LocalReconciliationNotFound("Customer accounting export unavailable");
  const flags:string[]=[];
  if(["FAILED","REVIEW_REQUIRED"].includes(job.status))flags.push("CUSTOMER_EXPORT_NEEDS_REVIEW");
  if(job.expired)flags.push("CUSTOMER_EXPORT_LEASE_EXPIRED");
  if(job.status==="SUCCEEDED"&&!job.mapped)flags.push("CUSTOMER_EXPORT_SUCCESS_WITHOUT_MAPPING");
  return {active:flags.length>0,flags,state:job.status,sourceDigest:evidenceHash([s.connectionId,s.customerAccountId,s.sourceKind,job,flags]),
    label:"Customer export",row:null,comparisonDigest:null,mappingDigest:null,reviewId:null,reviewAction:null};
}
const eventColumns=Prisma.sql`"id","sequence","sourceDigest","action","state","ownerIdentityId","ownerMembershipId","priority","dueAt","reason","actorIdentityId","actorMembershipId","recordedAt"`;
function eventScope(s:CaseScope){return Prisma.sql`"connectionId"=${s.connectionId}::uuid AND "customerAccountId"=${s.customerAccountId}::uuid
  AND "sourceKind"=${s.sourceKind} AND "sourceId"=${s.sourceId}::uuid AND "rowOrdinal"=${s.ordinal}`;}
export async function latestCaseEvent(tx:Prisma.TransactionClient,s:CaseScope):Promise<CaseEvent|null>{
  const [event]=await tx.$queryRaw<CaseEvent[]>(Prisma.sql`SELECT ${eventColumns} FROM "CommercialAccountingExceptionCaseEvent"
    WHERE ${eventScope(s)} ORDER BY "sequence" DESC LIMIT 1`);
  return event??null;
}
export async function accountingOwners(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,connectionId:string){
  requireAccountingManage(context);await requireCaseSandbox(tx,connectionId);
  const rows=await tx.$queryRaw<{identityId:string;membershipId:string;name:string}[]>`
    SELECT pi."id" AS "identityId",pm."id" AS "membershipId",COALESCE(NULLIF(CONCAT_WS(' ',u."firstName",u."lastName"),''),pi."id"::text) AS name
    FROM "PlatformIdentity" pi JOIN "PlatformMembership" pm ON pm."identityId"=pi."id" LEFT JOIN "User" u ON u."id"=pi."sourceUserId"
    WHERE accounting_statement_reviewer_active(pi."id",pm."id") ORDER BY name,pi."id",pm."id" LIMIT 501`;
  if(rows.length>500)throw new SubscriptionValidationError("Too many active accounting owners");
  return rows;
}
export function validateCaseAction(prior:CaseEvent|null,input:CaseMutation,actor:{identityId:string;membershipId:string},active:boolean,asOf:Date){
  if((prior?.sequence??0)!==input.expectedSequence)throw new SubscriptionConflictError("Accounting case sequence changed");
  if(!prior){if(input.action!=="ASSIGN"||!active)throw new SubscriptionConflictError("Current unassigned exception required");}
  else if(prior.state==="ACKNOWLEDGED"){if(input.action!=="REOPEN")throw new SubscriptionConflictError("Reopen acknowledged tracking first");}
  else{
    if(!["REASSIGN","FOLLOW_UP","ESCALATE","ACKNOWLEDGE"].includes(input.action))throw new SubscriptionConflictError("Open accounting case action required");
    const same=prior.ownerIdentityId===input.ownerIdentityId&&prior.ownerMembershipId===input.ownerMembershipId;
    if(input.action==="REASSIGN"){if(same)throw new SubscriptionConflictError("Select a different owner");}
    else{
      if(!same)throw new SubscriptionConflictError("Owner changed; reassign explicitly");
      if(["FOLLOW_UP","ACKNOWLEDGE"].includes(input.action)&&(prior.ownerIdentityId!==actor.identityId||prior.ownerMembershipId!==actor.membershipId))
        throw new SubscriptionConflictError("Only the current case owner may record follow-up or acknowledgment");
      if(input.action==="ESCALATE"&&(input.priority==="NORMAL"||(prior.priority==="URGENT"&&input.priority!=="URGENT")||
        (prior.priority===input.priority&&new Date(prior.dueAt!)>asOf)))throw new SubscriptionConflictError("Increase priority or renew an overdue escalation");
      if(["FOLLOW_UP","ACKNOWLEDGE"].includes(input.action)&&prior.priority!==input.priority)throw new SubscriptionConflictError("Use escalation or reassignment to change priority");
    }
  }
  if((input.action==="ACKNOWLEDGE")!==(input.dueAt===null)||input.dueAt&&new Date(input.dueAt)<=asOf)
    throw new SubscriptionValidationError("Open accounting cases require a future follow-up time");
}
export async function recordCaseEvent(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,input:CaseMutation){
  requireAccountingManage(context);await lockCaseCustomer(tx,input.customerAccountId);
  const source=await readCaseSource(tx,input);
  const [replay]=await tx.$queryRaw<(CaseEvent&{connectionId:string;customerAccountId:string;sourceKind:string;sourceId:string;rowOrdinal:number})[]>`
    SELECT * FROM "CommercialAccountingExceptionCaseEvent" WHERE "submissionKey"=${input.submissionKey}::uuid`;
  if(replay){
    if(replay.connectionId!==input.connectionId||replay.customerAccountId!==input.customerAccountId||replay.sourceKind!==input.sourceKind||
      replay.sourceId!==input.sourceId||replay.rowOrdinal!==input.ordinal||replay.sequence!==input.expectedSequence+1||replay.sourceDigest!==input.sourceDigest||
      replay.action!==input.action||replay.ownerIdentityId!==input.ownerIdentityId||replay.ownerMembershipId!==input.ownerMembershipId||replay.priority!==input.priority||
      replay.reason!==input.reason||(replay.dueAt?.toISOString()??null)!==(input.dueAt?new Date(input.dueAt).toISOString():null)||
      replay.actorIdentityId!==context.platformIdentityId||replay.actorMembershipId!==context.platformMembershipId)
      throw new SubscriptionConflictError("Case submission key already used");
    return {id:replay.id};
  }
  if(source.sourceDigest!==input.sourceDigest)throw new SubscriptionConflictError("Accounting source evidence changed; refresh");
  const prior=await latestCaseEvent(tx,input);
  const [{asOf,eligible}]=await tx.$queryRaw<{asOf:Date;eligible:boolean}[]>`
    SELECT CURRENT_TIMESTAMP AS "asOf",accounting_statement_reviewer_active(${input.ownerIdentityId}::uuid,${input.ownerMembershipId}::uuid) AS eligible`;
  if(!eligible)throw new SubscriptionConflictError("Selected owner lacks active accounting grants");
  validateCaseAction(prior,input,{identityId:context.platformIdentityId,membershipId:context.platformMembershipId},source.active,asOf);
  if(input.action==="ACKNOWLEDGE"&&input.sourceKind==="STATEMENT_EXCEPTION"){
    const pending=await tx.$queryRaw<{id:string}[]>`
      SELECT r."id" FROM "CommercialAccountingCorrectionRehearsal" r LEFT JOIN "CommercialAccountingCorrectionRehearsalDecision" d ON d."rehearsalId"=r."id"
      WHERE r."comparisonId"=${input.sourceId}::uuid AND r."rowOrdinal"=${input.ordinal} AND d."id" IS NULL LIMIT 1`;
    if(pending.length)throw new SubscriptionConflictError("Pending correction simulation requires independent review or return");
  }
  if(input.action==="ACKNOWLEDGE"){
    const pending=await tx.$queryRaw<{id:string}[]>(Prisma.sql`
      SELECT p."id" FROM "CommercialAccountingRemediationPacket" p LEFT JOIN "CommercialAccountingRemediationDecision" d ON d."packetId"=p."id"
      WHERE p."connectionId"=${input.connectionId}::uuid AND p."customerAccountId"=${input.customerAccountId}::uuid
        AND p."sourceKind"=${input.sourceKind} AND p."sourceId"=${input.sourceId}::uuid AND p."rowOrdinal"=${input.ordinal} AND d."id" IS NULL LIMIT 1`);
    if(pending.length)throw new SubscriptionConflictError("Pending remediation packet requires independent review or withdrawal");
  }
  const [saved]=await tx.$queryRaw<{id:string}[]>`
    INSERT INTO "CommercialAccountingExceptionCaseEvent" ("connectionId","customerAccountId","sourceKind","sourceId","rowOrdinal","sequence","sourceDigest","submissionKey",
      "action","state","ownerIdentityId","ownerMembershipId","priority","dueAt","reason","actorIdentityId","actorMembershipId")
    VALUES (${input.connectionId}::uuid,${input.customerAccountId}::uuid,${input.sourceKind},${input.sourceId}::uuid,${input.ordinal},${input.expectedSequence+1},
      ${input.sourceDigest},${input.submissionKey}::uuid,${input.action},${input.action==="ACKNOWLEDGE"?"ACKNOWLEDGED":"OPEN"},
      ${input.ownerIdentityId}::uuid,${input.ownerMembershipId}::uuid,${input.priority},${input.dueAt?new Date(input.dueAt):null}::timestamptz,${input.reason},
      ${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid)
    ON CONFLICT DO NOTHING RETURNING "id"`;
  if(!saved)throw new SubscriptionConflictError("Case changed; refresh");
  await writePlatformAudit(tx,context,"accounting.exception.case.event.recorded","CommercialAccountingExceptionCaseEvent",saved.id,input.reason,
    {connectionId:input.connectionId,customerAccountId:input.customerAccountId,sourceKind:input.sourceKind,sourceId:input.sourceId,ordinal:input.ordinal,
      sequence:input.expectedSequence+1,action:input.action,ownerIdentityId:input.ownerIdentityId,ownerMembershipId:input.ownerMembershipId,
      priority:input.priority,dueAt:input.dueAt,sourceDigest:input.sourceDigest,sourceResolved:false});
  return saved;
}

export async function caseDetail(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,s:CaseScope,before?:number){
  requireAccountingRead(context);
  const source=await readCaseSource(tx,s);
  const latest=await latestCaseEvent(tx,s);
  const ownerRows=latest?await tx.$queryRaw<{name:string;eligible:boolean}[]>`
    SELECT COALESCE(NULLIF(CONCAT_WS(' ',u."firstName",u."lastName"),''),pi."id"::text) AS name,
      accounting_statement_reviewer_active(pi."id",${latest.ownerMembershipId}::uuid) AS eligible
    FROM "PlatformIdentity" pi LEFT JOIN "User" u ON u."id"=pi."sourceUserId" WHERE pi."id"=${latest.ownerIdentityId}::uuid`:[];
  const history=await tx.$queryRaw<CaseEvent[]>(Prisma.sql`SELECT ${eventColumns} FROM "CommercialAccountingExceptionCaseEvent"
    WHERE ${eventScope(s)} ${before?Prisma.sql`AND "sequence"<${before}`:Prisma.empty} ORDER BY "sequence" DESC LIMIT 51`);
  const [{asOf}]=await tx.$queryRaw<{asOf:Date}[]>`SELECT CURRENT_TIMESTAMP AS "asOf"`;
  return {source,latest,owner:ownerRows.length?ownerRows[0]:null,rows:history.slice(0,50),nextBefore:history.length>50?history[49].sequence:null,
    actorIdentityId:context.platformIdentityId,actorMembershipId:context.platformMembershipId,asOf:asOf.toISOString(),sourceResolved:false as const};
}
export type CaseDetail=Awaited<ReturnType<typeof caseDetail>>;

type CaseRegisterRow={customerAccountId:string;customerCode:string;sourceKind:CaseScope["sourceKind"];sourceId:string;ordinal:number;eventId:string;
  sequence:number;state:string;ownerIdentityId:string;ownerMembershipId:string;ownerName:string;ownerEligible:boolean;priority:string;dueAt:Date|null;overdue:boolean;recordedAt:Date};
export async function caseRegister(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,input:CaseRead){
  requireAccountingRead(context);await requireCaseSandbox(tx,input.connectionId,input.customerAccountId);
  const rows=await tx.$queryRaw<CaseRegisterRow[]>(Prisma.sql`
    WITH latest AS (SELECT DISTINCT ON ("sourceKind","sourceId","rowOrdinal") * FROM "CommercialAccountingExceptionCaseEvent"
      WHERE "connectionId"=${input.connectionId}::uuid ${input.customerAccountId?Prisma.sql`AND "customerAccountId"=${input.customerAccountId}::uuid`:Prisma.empty}
      ORDER BY "sourceKind","sourceId","rowOrdinal","sequence" DESC)
    SELECT e."customerAccountId",c."accountCode" AS "customerCode",e."sourceKind",e."sourceId",e."rowOrdinal" AS ordinal,e."id" AS "eventId",
      e."sequence",e."state",e."ownerIdentityId",e."ownerMembershipId",COALESCE(NULLIF(CONCAT_WS(' ',u."firstName",u."lastName"),''),e."ownerIdentityId"::text) AS "ownerName",
      accounting_statement_reviewer_active(e."ownerIdentityId",e."ownerMembershipId") AS "ownerEligible",e."priority",e."dueAt",
      COALESCE(e."state"='OPEN' AND e."dueAt"<=CURRENT_TIMESTAMP,false) AS overdue,e."recordedAt"
    FROM latest e JOIN "CustomerAccount" c ON c."id"=e."customerAccountId" JOIN "PlatformIdentity" pi ON pi."id"=e."ownerIdentityId"
    LEFT JOIN "User" u ON u."id"=pi."sourceUserId"
    WHERE ${input.view==="all"?Prisma.sql`true`:input.view==="acknowledged"?Prisma.sql`e."state"='ACKNOWLEDGED'`:
      input.view==="mine"?Prisma.sql`e."state"='OPEN' AND e."ownerIdentityId"=${context.platformIdentityId}::uuid AND e."ownerMembershipId"=${context.platformMembershipId}::uuid`:
      input.view==="overdue"?Prisma.sql`e."state"='OPEN' AND e."dueAt"<=CURRENT_TIMESTAMP`:input.view==="escalated"?Prisma.sql`e."state"='OPEN' AND e."priority" IN ('HIGH','URGENT')`:Prisma.sql`e."state"='OPEN'`}
    ORDER BY overdue DESC,CASE e."priority" WHEN 'URGENT' THEN 0 WHEN 'HIGH' THEN 1 ELSE 2 END,e."dueAt" NULLS LAST,e."id" LIMIT 10001`);
  if(rows.length>10000)throw new SubscriptionValidationError("More than 10,000 accounting cases; narrow the view");
  const [{asOf}]=await tx.$queryRaw<{asOf:Date}[]>`SELECT CURRENT_TIMESTAMP AS "asOf"`;
  return {asOf:asOf.toISOString(),total:rows.length,open:rows.filter(r=>r.state==="OPEN").length,overdue:rows.filter(r=>r.overdue).length,
    reassignmentRequired:rows.filter(r=>r.state==="OPEN"&&!r.ownerEligible).length,page:input.page,pageSize:50,
    rows:input.format?rows:rows.slice((input.page-1)*50,input.page*50),sourceResolved:false as const};
}
export type CaseRegister=Awaited<ReturnType<typeof caseRegister>>;
export function caseRegisterCsv(report:CaseRegister){
  return [["Observed UTC","Customer ID","Customer code","Source kind","Source ID","Statement row","Latest event","Sequence","Tracking state","Owner identity",
    "Owner membership","Owner eligible","Priority","Due UTC","Overdue","Recorded UTC"],
    ...report.rows.map(r=>[report.asOf,r.customerAccountId,r.customerCode,r.sourceKind,r.sourceId,r.ordinal,r.eventId,r.sequence,r.state,r.ownerIdentityId,r.ownerMembershipId,
      r.ownerEligible,r.priority,r.dueAt,r.overdue,r.recordedAt])];
}
