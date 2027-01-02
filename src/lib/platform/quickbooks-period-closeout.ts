import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { readClientBillingReconciliation, type ReconciliationCurrencyRow, type ReconciliationException } from "@/lib/billing/client-reconciliation";
import { ledgerEvents } from "@/lib/billing/client-statement";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { readLocalReconciliation, LocalReconciliationNotFound } from "./quickbooks-local-reconciliation";
import { readStatementMappingEvidence } from "./quickbooks-statement-comparison";
import { countHistoricalRemediation,currentVerifiedStatementRemediations } from "./quickbooks-remediation";
import { caseRegister } from "./quickbooks-exception-cases";
import { readAccountingWorklist } from "./quickbooks-accounting-worklist";
import { SubscriptionConflictError, SubscriptionValidationError, writePlatformAudit } from "./subscriptions";

const hash = (value:unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const monthInput = z.string().regex(/^(20[0-9]{2})-(0[1-9]|1[0-2])$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const scopeFields = { connectionId:z.string().uuid(), customerAccountId:z.string().uuid(), month:monthInput };
type Scope = z.infer<z.ZodObject<typeof scopeFields>>;
const decisions = z.enum(["ACCEPT_LOCAL_READY","ACKNOWLEDGE_HELD","RETURN_FOR_FOLLOWUP","WITHDRAW"]);
export const closeoutMutation = z.discriminatedUnion("action",[
  z.object({action:z.literal("PREPARE"),...scopeFields,expectedSequence:z.number().int().min(0).max(2147483646),evidenceDigest:digest,
    submissionKey:z.string().uuid(),reason:z.string().trim().min(1).max(1000),confirmed:z.literal(true)}).strict(),
  z.object({action:z.literal("DECIDE"),...scopeFields,closeoutId:z.string().uuid(),evidenceDigest:digest,decision:decisions,
    submissionKey:z.string().uuid(),reason:z.string().trim().min(1).max(1000),confirmed:z.literal(true)}).strict(),
]);
type Mutation = z.infer<typeof closeoutMutation>;
type PrepareInput = Extract<Mutation,{action:"PREPARE"}>;
type DecideInput = Extract<Mutation,{action:"DECIDE"}>;
export const closeoutRead = z.object({
  connectionId:scopeFields.connectionId,customerAccountId:scopeFields.customerAccountId.optional(),month:monthInput,
  mode:z.enum(["portfolio","oversight","preview","history","record"]),closeoutId:z.string().uuid().optional(),
  page:z.coerce.number().int().min(1).max(2000).default(1),view:z.enum(["all","attention","reviewed"]).default("all"),format:z.literal("csv").optional(),
}).strict().refine(v=>v.mode==="oversight"||v.page<=200,{message:"Page exceeds register limit"});
type ReadInput = z.infer<typeof closeoutRead>;
type StatementEvidence = {id:string;coverage:string;recordedAt:Date;comparisonDigest:string;mappingDigest:string|null;exceptionCount:number;sourceCount:number};
type ControlInputs = {customerMapped:boolean;ledgerExceptionCount:number;mappingExceptionCount:number;localFollowUpCount:number;unsettledJobs:number;
  historicalOutstanding:number;openAccountingCases:number;statement:StatementEvidence|null;mappingDigest:string;periodEndExclusive:Date;lateRecordedCount:number;periodEventCount:number};
type Control = {code:string;count:number};
export function closeoutPeriod(month:string, asOf:Date) {
  monthInput.parse(month);
  const start=new Date(month+"-01T00:00:00.000Z");
  const endExclusive=new Date(start);
  endExclusive.setUTCMonth(endExclusive.getUTCMonth()+1);
  if(endExclusive>asOf)throw new SubscriptionValidationError("Select a completed UTC calendar month");
  return {start:start.toISOString().slice(0,10),end:new Date(endExclusive.getTime()-86400000).toISOString().slice(0,10),endExclusive};
}
export function evaluateCloseoutControls(input:ControlInputs) {
  const blockers:Control[]=[], warnings:Control[]=[];
  const add=(target:Control[],code:string,count:number)=>{if(count>0)target.push({code,count});};
  add(blockers,"CUSTOMER_MAPPING_MISSING",input.customerMapped?0:1);
  add(blockers,"LOCAL_LEDGER_VARIANCE",input.ledgerExceptionCount);
  add(blockers,"LOCAL_ACCOUNTING_MAPPING_FLAGS",input.mappingExceptionCount);
  add(blockers,"LOCAL_RECONCILIATION_FOLLOWUP_OUTSTANDING",input.localFollowUpCount);
  add(blockers,"CUSTOMER_OR_INVOICE_EXPORT_UNSETTLED",input.unsettledJobs);
  add(blockers,"STATEMENT_REVIEW_FOLLOWUP_OUTSTANDING",input.historicalOutstanding);
  add(blockers,"ACCOUNTING_CASE_FOLLOWUP_OUTSTANDING",input.openAccountingCases);
  if(!input.statement) add(blockers,"COMPLETE_STATEMENT_REQUIRED",1);
  else{
    add(blockers,"LATEST_STATEMENT_NOT_COMPLETE",input.statement.coverage==="COMPLETE_MAPPED_CUSTOMER"?0:1);
    add(blockers,"STATEMENT_PREDATES_PERIOD_END",new Date(input.statement.recordedAt)<input.periodEndExclusive?1:0);
    add(blockers,"STATEMENT_FRESHNESS_UNAVAILABLE",input.statement.mappingDigest===null?1:0);
    add(blockers,"STATEMENT_MAPPING_EVIDENCE_STALE",input.statement.mappingDigest!==null&&input.statement.mappingDigest!==input.mappingDigest?1:0);
    add(blockers,"LATEST_STATEMENT_EXCEPTIONS",input.statement.exceptionCount);
  }
  add(warnings,"LATE_RECORDED_PERIOD_EVENTS_INCLUDED",input.lateRecordedCount);
  add(warnings,"NO_PERIOD_MOVEMENT",input.periodEventCount===0?1:0);
  return {blockers,warnings,readiness:blockers.length?"HELD" as const:"READY" as const};
}
function readPermission(c:PlatformAuthorizationContext){requirePlatformAuthorization(c,{permission:"platform.subscription.read"});}
function managePermission(c:PlatformAuthorizationContext){readPermission(c);requirePlatformAuthorization(c,{permission:"platform.subscription.manage"});}

async function validateScope(tx:Prisma.TransactionClient,scope:Scope) {
  const rows=await tx.$queryRaw<{customerCode:string}[]>`
    SELECT c."accountCode" AS "customerCode" FROM "CommercialAccountingConnection" a CROSS JOIN "CustomerAccount" c
    WHERE a."id"=${scope.connectionId}::uuid AND a."provider"='QUICKBOOKS_ONLINE' AND a."environment"='SANDBOX'
      AND c."id"=${scope.customerAccountId}::uuid`;
  if(!rows.length)throw new LocalReconciliationNotFound("Sandbox closeout scope unavailable");
  const [{asOf}]=await tx.$queryRaw<{asOf:Date}[]>`SELECT CURRENT_TIMESTAMP AS "asOf"`;
  const period=closeoutPeriod(scope.month,asOf);
  return {...period,asOf,customerCode:rows[0].customerCode};
}
type JobEvidence={id:string;operation:string;status:string;attemptCount:number;updatedAt:Date;leaseExpiresAt:Date|null;expired:boolean};
async function jobEvidence(tx:Prisma.TransactionClient,scope:Scope){
  const jobs=await tx.$queryRaw<JobEvidence[]>`
    SELECT j."id",j."operation",j."status",j."attemptCount",j."updatedAt",j."leaseExpiresAt",
      COALESCE(j."status"='PROCESSING' AND j."leaseExpiresAt"<=CURRENT_TIMESTAMP,false) AS expired
    FROM "CommercialAccountingSyncJob" j WHERE j."connectionId"=${scope.connectionId}::uuid AND (
      (j."operation"='CUSTOMER_EXPORT' AND j."sourceKey"=${scope.customerAccountId})
      OR (j."operation"='INVOICE_EXPORT' AND EXISTS (SELECT 1 FROM "CommercialInvoice" i
        WHERE i."customerAccountId"=${scope.customerAccountId}::uuid AND i."id"::text=j."sourceKey")))
    ORDER BY j."id" LIMIT 10001`;
  if(jobs.length>10000)throw new SubscriptionValidationError("Customer export-job evidence exceeds the closeout limit");
  return jobs;
}
export type CloseoutSnapshot = {
  connectionId:string;customerAccountId:string;customerCode:string;month:string;start:string;end:string;asOf:string;
  currencies:ReconciliationCurrencyRow[];ledgerExceptions:ReconciliationException[];
  evidenceDigest:string;ledgerDigest:string;mappingDigest:string;reviewDigest:string;jobDigest:string;
  ledgerEventCount:number;mappingExceptionCount:number;localFollowUpCount:number;unsettledJobs:number;historicalOutstanding:number;openAccountingCases?:number;historicalRemediated?:number;caseOversight?:{overdue:number;urgent:number;reassignmentRequired:number};
  statement:StatementEvidence|null;customerMapped:boolean;blockers:Control[];warnings:Control[];readiness:"HELD"|"READY";
  providerVerified:false;periodLocked:false;
};
export async function previewCloseout(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,scope:Scope):Promise<CloseoutSnapshot>{
  readPermission(context);
  const {asOf,start,end,endExclusive,customerCode}=await validateScope(tx,scope);
  const ledger=await readClientBillingReconciliation(tx,scope.customerAccountId,{start,end,format:"csv"});
  const events=await tx.$queryRaw<unknown[]>(Prisma.sql`
    SELECT id,"invoiceId","currency",kind,"effectiveAt","recordedAt",amount::text AS "amountCents"
    FROM (${ledgerEvents(scope.customerAccountId,undefined,true)}) e ORDER BY id LIMIT 20001`);
  if(events.length>20000)throw new SubscriptionValidationError("Customer ledger evidence exceeds 20,000 events; contact accounting administration");
  const {mappingDigest,customerMapped}=await readStatementMappingEvidence(tx,scope.connectionId,scope.customerAccountId);
  const local=await readLocalReconciliation(tx,context,{connectionId:scope.connectionId,customerAccountId:scope.customerAccountId,view:"all",page:1,format:"csv"});
  const work=await readAccountingWorklist(tx,context,{connectionId:scope.connectionId,customerAccountId:scope.customerAccountId,kind:"statements",view:"attention",page:1,format:"csv"});
  const cases=await caseRegister(tx,context,{connectionId:scope.connectionId,customerAccountId:scope.customerAccountId,mode:"register",view:"all",page:1,format:"csv"});
  const jobs=await jobEvidence(tx,scope);
  const [statement]=await tx.$queryRaw<StatementEvidence[]>`
    SELECT "id","coverage","recordedAt","comparisonDigest","result"->>'mappingDigest' AS "mappingDigest","exceptionCount","sourceCount"
    FROM "CommercialAccountingStatementComparison" WHERE "connectionId"=${scope.connectionId}::uuid AND "customerAccountId"=${scope.customerAccountId}::uuid
    ORDER BY "recordedAt" DESC,"id" LIMIT 1`;
  const verified=await currentVerifiedStatementRemediations(tx,scope,mappingDigest,statement?.id??null);
  const {historicalOutstanding,historicalRemediated}=countHistoricalRemediation(work.rows,verified);
  const sum=(key:"exceptionCount"|"lateRecordedCount"|"periodEventCount")=>ledger.currencies.reduce((n,r)=>n+Number(r[key]),0);
  const localFollowUpCount=local.rows.filter(r=>["FOLLOW_UP","OVERDUE","STALE"].includes(r.reviewState)).length;
  const unsettledJobs=jobs.filter(j=>["PENDING","PROCESSING","FAILED","REVIEW_REQUIRED"].includes(j.status)).length;
  const fact={customerMapped,ledgerExceptionCount:sum("exceptionCount"),mappingExceptionCount:local.attentionCount,localFollowUpCount,unsettledJobs,
    historicalOutstanding,openAccountingCases:cases.open,statement:statement??null,mappingDigest,periodEndExclusive:endExclusive,lateRecordedCount:sum("lateRecordedCount"),periodEventCount:sum("periodEventCount")};
  const controls=evaluateCloseoutControls(fact);
  const ledgerDigest=hash(events),jobDigest=hash(jobs);
  // Review/action identity and state are included, with observation timestamps excluded.
  const reviewDigest=hash([local.rows.map(r=>[r.id,r.snapshotHash,r.latestReview?.id??null,r.reviewState]),work.rows.map(r=>[r.comparisonId,r.ordinal,r.reviewId,r.state,r.dueAt,r.overdue]),cases.rows.map(r=>[r.eventId,r.state,r.ownerIdentityId,r.ownerMembershipId,r.ownerEligible,r.priority,r.dueAt,r.overdue]),verified]);
  const base={connectionId:scope.connectionId,customerAccountId:scope.customerAccountId,customerCode,month:scope.month,start,end,
    currencies:ledger.currencies,ledgerExceptions:ledger.exceptions,ledgerDigest,mappingDigest,reviewDigest,jobDigest,ledgerEventCount:events.length,
    mappingExceptionCount:local.attentionCount,localFollowUpCount,unsettledJobs,historicalOutstanding,historicalRemediated,openAccountingCases:cases.open,caseOversight:{overdue:cases.overdue,urgent:cases.rows.filter(r=>r.state==="OPEN"&&r.priority==="URGENT").length,reassignmentRequired:cases.reassignmentRequired},statement:statement??null,customerMapped,
    ...controls,providerVerified:false as const,periodLocked:false as const};
  return {...base,asOf:asOf.toISOString(),evidenceDigest:hash(base)};
}

type CloseoutDecision={id:string;decision:z.infer<typeof decisions>;evidenceDigest:string;reason:string;actorIdentityId:string;actorMembershipId:string;recordedAt:Date};
type CloseoutHeader={id:string;connectionId:string;customerAccountId:string;periodStart:string;sequence:number;evidenceDigest:string;readiness:"READY"|"HELD";
  blockerCount:number;reason:string;actorIdentityId:string;actorMembershipId:string;recordedAt:Date;decision:CloseoutDecision|null};
type StoredCloseout=CloseoutHeader&{snapshot:CloseoutSnapshot};
const decisionJson=Prisma.sql`CASE WHEN d."id" IS NULL THEN NULL ELSE jsonb_build_object('id',d."id",'decision',d."decision",'evidenceDigest',d."evidenceDigest",
  'reason',d."reason",'actorIdentityId',d."actorIdentityId",'actorMembershipId',d."actorMembershipId",'recordedAt',d."recordedAt") END AS decision`;
const headerColumns=Prisma.sql`p."id",p."connectionId",p."customerAccountId",p."periodStart"::text AS "periodStart",p."sequence",p."evidenceDigest",p."readiness",
  p."blockerCount",p."reason",p."actorIdentityId",p."actorMembershipId",p."recordedAt",${decisionJson}`;
const joinDecision=Prisma.sql`LEFT JOIN "CommercialAccountingPeriodCloseoutDecision" d ON d."closeoutId"=p."id"`;
async function latestCloseout(tx:Prisma.TransactionClient,scope:Scope){
  const [row]=await tx.$queryRaw<CloseoutHeader[]>(Prisma.sql`SELECT ${headerColumns}
    FROM "CommercialAccountingPeriodCloseout" p ${joinDecision}
    WHERE p."connectionId"=${scope.connectionId}::uuid AND p."customerAccountId"=${scope.customerAccountId}::uuid AND p."periodStart"=${scope.month+"-01"}::date
    ORDER BY p."sequence" DESC LIMIT 1`);
  return row??null;
}
export function closeoutState(latest:CloseoutHeader|null,snapshot?:CloseoutSnapshot){
  if(!latest)return "NOT_PREPARED";
  if(snapshot&&latest.evidenceDigest!==snapshot.evidenceDigest)return "EVIDENCE_CHANGED";
  if(!latest.decision)return latest.readiness==="READY"?"READY_AWAITING_REVIEW":"HELD_AWAITING_REVIEW";
  return latest.decision.decision;
}
export async function closeoutPreview(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,scope:Scope){
  const snapshot=await previewCloseout(tx,context,scope);
  const latest=await latestCloseout(tx,scope);
  return {snapshot,latest,state:closeoutState(latest,snapshot),actorIdentityId:context.platformIdentityId};
}
export type CloseoutPreview=Awaited<ReturnType<typeof closeoutPreview>>;
export function validateCloseoutPreparation(latest:CloseoutHeader|null,input:Pick<PrepareInput,"expectedSequence"|"evidenceDigest">,snapshot:CloseoutSnapshot){
  if((latest?.sequence??0)!==input.expectedSequence||snapshot.evidenceDigest!==input.evidenceDigest)
    throw new SubscriptionConflictError("Closeout evidence or revision changed; preview again");
  if(latest&&!latest.decision)throw new SubscriptionConflictError("Prior closeout requires a decision or withdrawal");
  if(latest?.decision?.decision==="ACCEPT_LOCAL_READY"&&latest.evidenceDigest===snapshot.evidenceDigest)
    throw new SubscriptionConflictError("Unchanged ready closeout already reviewed");
}
async function lockCustomer(tx:Prisma.TransactionClient,scope:Scope){
  await tx.$queryRaw`SELECT "id" FROM "CustomerAccount" WHERE "id"=${scope.customerAccountId}::uuid FOR UPDATE`;
}
export async function prepareCloseout(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,input:PrepareInput){
  managePermission(context);
  await lockCustomer(tx,input);
  await validateScope(tx,input);
  const [replay]=await tx.$queryRaw<CloseoutHeader[]>`
    SELECT "id","connectionId","customerAccountId","periodStart"::text AS "periodStart","sequence","evidenceDigest","reason","actorIdentityId","actorMembershipId"
    FROM "CommercialAccountingPeriodCloseout" WHERE "submissionKey"=${input.submissionKey}::uuid`;
  if(replay){
    if(replay.connectionId!==input.connectionId||replay.customerAccountId!==input.customerAccountId||replay.periodStart!==input.month+"-01"||
      replay.sequence!==input.expectedSequence+1||replay.evidenceDigest!==input.evidenceDigest||replay.reason!==input.reason||
      replay.actorIdentityId!==context.platformIdentityId||replay.actorMembershipId!==context.platformMembershipId)
      throw new SubscriptionConflictError("Closeout submission key already used");
    return {id:replay.id};
  }
  const snapshot=await previewCloseout(tx,context,input);
  const latest=await latestCloseout(tx,input);
  validateCloseoutPreparation(latest,input,snapshot);
  const saved=await tx.$queryRaw<{id:string}[]>`
    INSERT INTO "CommercialAccountingPeriodCloseout" ("connectionId","customerAccountId","periodStart","sequence","submissionKey","evidenceDigest","readiness","blockerCount",
      "snapshot","reason","actorIdentityId","actorMembershipId")
    VALUES (${input.connectionId}::uuid,${input.customerAccountId}::uuid,${input.month+"-01"}::date,${input.expectedSequence+1},${input.submissionKey}::uuid,
      ${snapshot.evidenceDigest},${snapshot.readiness},${snapshot.blockers.length},${JSON.stringify(snapshot)}::jsonb,${input.reason},
      ${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid)
    ON CONFLICT DO NOTHING RETURNING "id"`;
  if(!saved.length)throw new SubscriptionConflictError("Closeout changed; refresh");
  await writePlatformAudit(tx,context,"accounting.period.closeout.prepared","CommercialAccountingPeriodCloseout",saved[0].id,input.reason,
    {connectionId:input.connectionId,customerAccountId:input.customerAccountId,month:input.month,sequence:input.expectedSequence+1,readiness:snapshot.readiness,
      evidenceDigest:snapshot.evidenceDigest,blockers:snapshot.blockers,providerVerified:false,periodLocked:false});
  return saved[0];
}
export function validateCloseoutDecision(proposal:CloseoutHeader,input:Pick<DecideInput,"decision"|"evidenceDigest">,actorIdentityId:string,current?:CloseoutSnapshot){
  if(proposal.decision||proposal.evidenceDigest!==input.evidenceDigest)throw new SubscriptionConflictError("Closeout decision or evidence changed");
  if(input.decision==="WITHDRAW"){
    if(proposal.actorIdentityId!==actorIdentityId)throw new SubscriptionConflictError("Only the preparer may withdraw");
  }else if(proposal.actorIdentityId===actorIdentityId)throw new SubscriptionConflictError("A different reviewer must decide");
  if(input.decision==="ACCEPT_LOCAL_READY"||input.decision==="ACKNOWLEDGE_HELD"){
    const readiness=input.decision==="ACCEPT_LOCAL_READY"?"READY":"HELD";
    if(proposal.readiness!==readiness||current?.readiness!==readiness||current.evidenceDigest!==proposal.evidenceDigest)
      throw new SubscriptionConflictError("Closeout evidence or readiness changed; return or withdraw and prepare again");
  }
}
export async function decideCloseout(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,input:DecideInput){
  managePermission(context);
  await lockCustomer(tx,input);
  await validateScope(tx,input);
  const [replay]=await tx.$queryRaw<(CloseoutDecision&{closeoutId:string})[]>`
    SELECT d."id",d."closeoutId",d."evidenceDigest",d."decision",d."reason",d."actorIdentityId",d."actorMembershipId",d."recordedAt"
    FROM "CommercialAccountingPeriodCloseoutDecision" d WHERE d."submissionKey"=${input.submissionKey}::uuid`;
  if(replay){
    if(replay.closeoutId!==input.closeoutId||replay.evidenceDigest!==input.evidenceDigest||replay.decision!==input.decision||
      replay.reason!==input.reason||replay.actorIdentityId!==context.platformIdentityId||replay.actorMembershipId!==context.platformMembershipId)
      throw new SubscriptionConflictError("Closeout decision submission key already used");
    const [match]=await tx.$queryRaw<{id:string}[]>`SELECT "id" FROM "CommercialAccountingPeriodCloseout"
      WHERE "id"=${input.closeoutId}::uuid AND "connectionId"=${input.connectionId}::uuid AND "customerAccountId"=${input.customerAccountId}::uuid AND "periodStart"=${input.month+"-01"}::date`;
    if(!match)throw new LocalReconciliationNotFound("Closeout unavailable");
    return {id:replay.id};
  }
  const latest=await latestCloseout(tx,input);
  if(!latest||latest.id!==input.closeoutId)throw new SubscriptionConflictError("Select the current period closeout");
  const current=input.decision==="ACCEPT_LOCAL_READY"||input.decision==="ACKNOWLEDGE_HELD"?await previewCloseout(tx,context,input):undefined;
  validateCloseoutDecision(latest,input,context.platformIdentityId,current);
  const saved=await tx.$queryRaw<{id:string}[]>`
    INSERT INTO "CommercialAccountingPeriodCloseoutDecision" ("closeoutId","submissionKey","evidenceDigest","decision","reason","actorIdentityId","actorMembershipId")
    VALUES (${latest.id}::uuid,${input.submissionKey}::uuid,${input.evidenceDigest},${input.decision},${input.reason},${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid)
    ON CONFLICT DO NOTHING RETURNING "id"`;
  if(!saved.length)throw new SubscriptionConflictError("Closeout already decided");
  await writePlatformAudit(tx,context,"accounting.period.closeout.decision.recorded","CommercialAccountingPeriodCloseoutDecision",saved[0].id,input.reason,
    {connectionId:input.connectionId,customerAccountId:input.customerAccountId,month:input.month,closeoutId:latest.id,sequence:latest.sequence,
      evidenceDigest:input.evidenceDigest,decision:input.decision,providerVerified:false,periodLocked:false});
  return saved[0];
}

export async function closeoutHistory(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,scope:Scope,page:number){
  readPermission(context);await validateScope(tx,scope);
  const rows=await tx.$queryRaw<CloseoutHeader[]>(Prisma.sql`
    SELECT ${headerColumns} FROM "CommercialAccountingPeriodCloseout" p ${joinDecision}
    WHERE p."connectionId"=${scope.connectionId}::uuid AND p."customerAccountId"=${scope.customerAccountId}::uuid AND p."periodStart"=${scope.month+"-01"}::date
    ORDER BY p."sequence" DESC LIMIT 51 OFFSET ${(page-1)*50}`);
  return {rows:rows.slice(0,50),page,hasMore:rows.length>50};
}
export type CloseoutHistory=Awaited<ReturnType<typeof closeoutHistory>>;
export async function readCloseoutRecord(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,scope:Scope,closeoutId:string){
  readPermission(context);await validateScope(tx,scope);
  const [record]=await tx.$queryRaw<StoredCloseout[]>(Prisma.sql`SELECT ${headerColumns},p."snapshot"
    FROM "CommercialAccountingPeriodCloseout" p ${joinDecision}
    WHERE p."id"=${closeoutId}::uuid AND p."connectionId"=${scope.connectionId}::uuid AND p."customerAccountId"=${scope.customerAccountId}::uuid
      AND p."periodStart"=${scope.month+"-01"}::date`);
  if(!record)throw new LocalReconciliationNotFound("Period closeout unavailable");
  return record;
}
export type CloseoutRecord=Awaited<ReturnType<typeof readCloseoutRecord>>;

type PortfolioRow={customerAccountId:string;customerCode:string;displayName:string;customerMapped:boolean;closeoutId:string|null;sequence:number|null;
  readiness:"READY"|"HELD"|null;decision:string|null;blockerCount:number|null;recordedAt:Date|null};
type RecordedCurrencyTotals={currency:string;accounts:number;openingCents:string;issuedCents:string;voidedCents:string;paymentCents:string;
  paymentReversalCents:string;creditCents:string;creditReversalCents:string;periodChangeCents:string;closingCents:string;laterChangeCents:string;
  currentBalanceCents:string;exceptionCount:string;lateRecordedCount:string};
async function portfolioEvidence(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,input:ReadInput){
  readPermission(context);
  const [connection]=await tx.$queryRaw<{id:string}[]>`SELECT "id" FROM "CommercialAccountingConnection" WHERE "id"=${input.connectionId}::uuid
    AND "provider"='QUICKBOOKS_ONLINE' AND "environment"='SANDBOX'`;
  if(!connection)throw new LocalReconciliationNotFound("Sandbox closeout scope unavailable");
  const [{asOf}]=await tx.$queryRaw<{asOf:Date}[]>`SELECT CURRENT_TIMESTAMP AS "asOf"`;
  const {start}=closeoutPeriod(input.month,asOf);
  const rows=await tx.$queryRaw<PortfolioRow[]>(Prisma.sql`
    WITH candidates AS (
      SELECT "customerAccountId" FROM "CommercialAccountingCustomerMap" WHERE "connectionId"=${input.connectionId}::uuid
      UNION
      SELECT a."id" FROM "CommercialAccountingSyncJob" j JOIN "CustomerAccount" a ON a."id"::text=j."sourceKey"
        WHERE j."connectionId"=${input.connectionId}::uuid AND j."operation"='CUSTOMER_EXPORT'
      UNION
      SELECT i."customerAccountId" FROM "CommercialAccountingInvoiceMap" m JOIN "CommercialInvoice" i ON i."id"=m."invoiceId"
        WHERE m."connectionId"=${input.connectionId}::uuid
      UNION
      SELECT i."customerAccountId" FROM "CommercialAccountingSyncJob" j JOIN "CommercialInvoice" i ON i."id"::text=j."sourceKey"
        WHERE j."connectionId"=${input.connectionId}::uuid AND j."operation"='INVOICE_EXPORT'
      UNION
      SELECT i."customerAccountId" FROM "CommercialAccountingCreditMap" m JOIN "CommercialInvoiceCredit" cr ON cr."id"=m."creditId"
        JOIN "CommercialInvoice" i ON i."id"=cr."invoiceId" WHERE m."connectionId"=${input.connectionId}::uuid
      UNION
      SELECT "customerAccountId" FROM "CommercialAccountingExceptionCaseEvent" WHERE "connectionId"=${input.connectionId}::uuid
      UNION
      SELECT "customerAccountId" FROM "CommercialAccountingStatementComparison" WHERE "connectionId"=${input.connectionId}::uuid
      UNION
      SELECT "customerAccountId" FROM "CommercialAccountingPeriodCloseout" WHERE "connectionId"=${input.connectionId}::uuid AND "periodStart"=${start}::date
    )
    SELECT a."id" AS "customerAccountId",a."accountCode" AS "customerCode",a."displayName",m."customerAccountId" IS NOT NULL AS "customerMapped",
      p."id" AS "closeoutId",p."sequence",p."readiness",d."decision",p."blockerCount",p."recordedAt"
    FROM candidates c JOIN "CustomerAccount" a ON a."id"=c."customerAccountId"
    LEFT JOIN "CommercialAccountingCustomerMap" m ON m."connectionId"=${input.connectionId}::uuid AND m."customerAccountId"=a."id"
    LEFT JOIN LATERAL (SELECT * FROM "CommercialAccountingPeriodCloseout" p WHERE p."connectionId"=${input.connectionId}::uuid
      AND p."customerAccountId"=a."id" AND p."periodStart"=${start}::date ORDER BY p."sequence" DESC LIMIT 1) p ON true
    LEFT JOIN "CommercialAccountingPeriodCloseoutDecision" d ON d."closeoutId"=p."id"
    WHERE ${input.view==="reviewed"?Prisma.sql`d."decision"='ACCEPT_LOCAL_READY'`:input.view==="attention"?Prisma.sql`d."decision" IS DISTINCT FROM 'ACCEPT_LOCAL_READY'`:Prisma.sql`true`}
    ORDER BY ${input.mode==="oversight"?Prisma.sql`a."accountCode",a."id"`:Prisma.sql`(d."decision"='ACCEPT_LOCAL_READY') ASC NULLS FIRST,a."accountCode",a."id"`} LIMIT 10001`);
  if(rows.length>10000)throw new SubscriptionValidationError("More than 10,000 matching closeout accounts");
  return {rows,asOf,start};
}
export async function closeoutPortfolio(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,input:ReadInput){
  const {rows,asOf,start}=await portfolioEvidence(tx,context,input);
  const ids=rows.flatMap(r=>r.closeoutId?[r.closeoutId]:[]);
  const recordedTotals=ids.length?await tx.$queryRaw<RecordedCurrencyTotals[]>(Prisma.sql`
    SELECT r.item->>'currency' AS currency,count(*)::integer AS accounts,
      sum((r.item->>'openingCents')::numeric)::text AS "openingCents",sum((r.item->>'issuedCents')::numeric)::text AS "issuedCents",
      sum((r.item->>'voidedCents')::numeric)::text AS "voidedCents",sum((r.item->>'paymentCents')::numeric)::text AS "paymentCents",
      sum((r.item->>'paymentReversalCents')::numeric)::text AS "paymentReversalCents",sum((r.item->>'creditCents')::numeric)::text AS "creditCents",
      sum((r.item->>'creditReversalCents')::numeric)::text AS "creditReversalCents",sum((r.item->>'periodChangeCents')::numeric)::text AS "periodChangeCents",
      sum((r.item->>'closingCents')::numeric)::text AS "closingCents",sum((r.item->>'laterChangeCents')::numeric)::text AS "laterChangeCents",
      sum((r.item->>'currentBalanceCents')::numeric)::text AS "currentBalanceCents",sum((r.item->>'exceptionCount')::numeric)::text AS "exceptionCount",
      sum((r.item->>'lateRecordedCount')::numeric)::text AS "lateRecordedCount"
    FROM "CommercialAccountingPeriodCloseout" p CROSS JOIN LATERAL jsonb_array_elements(p."snapshot"->'currencies') r(item)
    WHERE p."connectionId"=${input.connectionId}::uuid AND p."periodStart"=${start}::date
      AND p."id" IN (${Prisma.join(ids.map(id=>Prisma.sql`${id}::uuid`))}) GROUP BY r.item->>'currency' ORDER BY currency`):[];
  return {month:input.month,asOf:asOf.toISOString(),providerVerified:false as const,periodLocked:false as const,
    total:rows.length,reviewed:rows.filter(r=>r.decision==="ACCEPT_LOCAL_READY").length,notPrepared:rows.filter(r=>!r.closeoutId).length,
    recordedAccounts:ids.length,recordedTotals,awaiting:rows.filter(r=>r.closeoutId&&!r.decision).length,page:input.page,pageSize:50,
    rows:input.format?rows:rows.slice((input.page-1)*50,input.page*50)};
}
export type CloseoutPortfolio=Awaited<ReturnType<typeof closeoutPortfolio>>;

// A recorded decision is historical. Only a matching current READY packet
// counts as locally accepted at this observation; this never locks a period.
export function closeoutOversightState(latest:CloseoutHeader|null,current:CloseoutSnapshot){
  if(!latest)return current.readiness==="READY"?"READY_NOT_PREPARED":"HELD_NOT_PREPARED";
  if(latest.evidenceDigest!==current.evidenceDigest||latest.readiness!==current.readiness||
    latest.decision&&latest.decision.evidenceDigest!==current.evidenceDigest)
    return latest.decision?"EVIDENCE_CHANGED_REPREPARE":"EVIDENCE_CHANGED_AWAITING_DECISION";
  if(!latest.decision)return current.readiness==="READY"?"READY_AWAITING_REVIEW":"HELD_AWAITING_REVIEW";
  if(latest.decision.decision==="ACCEPT_LOCAL_READY"&&current.readiness==="READY")return "CURRENT_ACCEPTED_LOCAL";
  if(latest.decision.decision==="ACKNOWLEDGE_HELD"&&current.readiness==="HELD")return "HELD_ACKNOWLEDGED";
  return "REPREPARE_REQUIRED";
}
const totalFields=["openingCents","issuedCents","voidedCents","paymentCents","paymentReversalCents","creditCents","creditReversalCents",
  "periodChangeCents","closingCents","laterChangeCents","currentBalanceCents","differenceCents","exceptionCount","absoluteDifferenceCents","lateRecordedCount"] as const;
export function oversightCurrencyTotals(snapshots:Pick<CloseoutSnapshot,"currencies">[]){
  const groups=new Map<string,{accounts:number;totals:Record<typeof totalFields[number],bigint>}>();
  for(const snapshot of snapshots)for(const row of snapshot.currencies){
    let group=groups.get(row.currency);
    if(!group){group={accounts:0,totals:Object.fromEntries(totalFields.map(k=>[k,0n])) as Record<typeof totalFields[number],bigint>};groups.set(row.currency,group);}
    group.accounts++;
    for(const k of totalFields)group.totals[k]+=BigInt(row[k]);
  }
  return [...groups.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([currency,{accounts,totals}])=>({
    currency,accounts,...Object.fromEntries(totalFields.map(k=>[k,totals[k].toString()])) as Record<typeof totalFields[number],string>}));
}
export async function closeoutOversight(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,input:ReadInput){
  const {rows:candidates,asOf}=await portfolioEvidence(tx,context,{...input,mode:"oversight",view:"all"});
  // Bound expensive independent evidence recalculation. A failed account fails
  // the whole page, rather than silently omitting it from the totals.
  const pageSize=5;
  const selected=candidates.slice((input.page-1)*pageSize,input.page*pageSize);
  const current:CloseoutSnapshot[]=[];
  const rows=[];
  for(const candidate of selected){
    const {snapshot,latest}=await closeoutPreview(tx,context,{connectionId:input.connectionId,customerAccountId:candidate.customerAccountId,month:input.month});
    current.push(snapshot);
    rows.push({...candidate,state:closeoutOversightState(latest,snapshot),currentReadiness:snapshot.readiness,
      currentEvidenceDigest:snapshot.evidenceDigest,recordedEvidenceDigest:latest?.evidenceDigest??null,blockers:snapshot.blockers,
      caseOversight:snapshot.caseOversight,statementRecordedAt:snapshot.statement?.recordedAt??null});
  }
  const summary={checked:rows.length,currentAccepted:rows.filter(r=>r.state==="CURRENT_ACCEPTED_LOCAL").length,
    attention:rows.filter(r=>r.state!=="CURRENT_ACCEPTED_LOCAL").length,changedEvidence:rows.filter(r=>r.state.startsWith("EVIDENCE_CHANGED")).length,
    held:rows.filter(r=>r.currentReadiness==="HELD").length,notPrepared:rows.filter(r=>!r.closeoutId).length,
    awaitingDecision:rows.filter(r=>r.closeoutId&&!r.decision).length};
  const totals=oversightCurrencyTotals(current);
  const report={connectionId:input.connectionId,month:input.month,asOf:asOf.toISOString(),total:candidates.length,page:input.page,pageSize,
    summary,rows,totals,providerVerified:false as const,periodLocked:false as const,ledgerMutation:false as const};
  return {...report,evidenceDigest:hash(report)};
}
export type CloseoutOversight=Awaited<ReturnType<typeof closeoutOversight>>;
export function closeoutOversightCsv(r:CloseoutOversight){
  return [["Current local closeout oversight — observed page only"],["Connection",r.connectionId,"UTC month",r.month,"Observed UTC",r.asOf,
    "Page",r.page,"Page size",r.pageSize,"Total candidates",r.total,"Evidence SHA-256",r.evidenceDigest],
    ["Provider verified",false,"Period locked",false,"Ledger mutation",false],["Page metric","Count"],...Object.entries(r.summary),
    ["Customer ID","Customer code","Customer","Recorded closeout","Recorded revision","Recorded decision","Recorded evidence SHA-256","Current state","Current readiness",
      "Current evidence SHA-256","Current blockers","Overdue cases","Urgent cases","Reassignment required","Statement observed UTC"],
    ...r.rows.map(c=>[c.customerAccountId,c.customerCode,c.displayName,c.closeoutId,c.sequence,c.decision,c.recordedEvidenceDigest,c.state,c.currentReadiness,
      c.currentEvidenceDigest,c.blockers.map(b=>b.code+":"+b.count).join("; "),c.caseOversight?.overdue,c.caseOversight?.urgent,c.caseOversight?.reassignmentRequired,c.statementRecordedAt]),
    ["Current local currency totals — this page only; different pages may have different observation times"],
    ["Currency","Accounts",...totalFields],...r.totals.map(c=>[c.currency,c.accounts,...totalFields.map(k=>c[k])])];
}

export function closeoutPacketCsv(snapshot:CloseoutSnapshot,record?:CloseoutRecord){
  return [
    ["Sandbox connection",snapshot.connectionId,"Customer account",snapshot.customerAccountId,"Customer code",snapshot.customerCode],
    ["UTC month",snapshot.month,"Evidence observed UTC",snapshot.asOf,"Local readiness",snapshot.readiness,"Provider verified","No","Period locked","No"],
    ["Evidence SHA-256",snapshot.evidenceDigest,"Ledger SHA-256",snapshot.ledgerDigest,"Mapping SHA-256",snapshot.mappingDigest],
    ["Review SHA-256",snapshot.reviewDigest,"Job evidence SHA-256",snapshot.jobDigest,"Statement comparison",snapshot.statement?.id],
    ["Open assigned accounting cases",snapshot.openAccountingCases??"Not evaluated in historical packet","Current verified historical remediations",snapshot.historicalRemediated??"Not evaluated in historical packet"],
    ["Overdue accounting cases",snapshot.caseOversight?.overdue??"Not evaluated in historical packet","Urgent accounting cases",snapshot.caseOversight?.urgent??"Not evaluated in historical packet","Need owner reassignment",snapshot.caseOversight?.reassignmentRequired??"Not evaluated in historical packet"],
    ...(record?[["Recorded closeout",record.id,"Revision",record.sequence,"Prepared UTC",record.recordedAt,"Decision",record.decision?.decision??"AWAITING_REVIEW",
      "Decision UTC",record.decision?.recordedAt]]:[]),
    ["Currency","Opening cents","Issued cents","Voided cents","Payment cents","Payment reversal cents","Credit cents","Credit reversal cents","Period change cents","Closing cents",
      "Later change cents","Current balance cents","Ledger difference cents","Ledger variance count","Period event count","Late recorded count"],
    ...snapshot.currencies.map(r=>[r.currency,r.openingCents,r.issuedCents,r.voidedCents,r.paymentCents,r.paymentReversalCents,r.creditCents,r.creditReversalCents,r.periodChangeCents,r.closingCents,
      r.laterChangeCents,r.currentBalanceCents,r.differenceCents,r.exceptionCount,r.periodEventCount,r.lateRecordedCount]),
    ["Control","Code","Count"],
    ...snapshot.blockers.map(c=>["BLOCKER",c.code,c.count]),...snapshot.warnings.map(c=>["ADVISORY",c.code,c.count]),
    ["Invoice ID","Invoice number","Currency","Local status","Event balance cents","Current balance cents","Difference cents"],
    ...snapshot.ledgerExceptions.map(e=>[e.invoiceId,e.invoiceNumber,e.currency,e.status,e.eventBalanceCents,e.currentBalanceCents,e.differenceCents]),
  ];
}
export function closeoutPortfolioCsv(report:CloseoutPortfolio){
  return [["UTC month","Observed UTC","Customer ID","Customer code","Customer","Mapped","Closeout ID","Revision","Recorded readiness","Recorded decision","Blocker categories","Prepared UTC"],
    ...report.rows.map(r=>[report.month,report.asOf,r.customerAccountId,r.customerCode,r.displayName,r.customerMapped,r.closeoutId,r.sequence,
      r.readiness,r.decision,r.blockerCount,r.recordedAt]),
    ["Recorded snapshot totals only; includes held accounts and excludes unprepared accounts. Not current balances."],
    ["Currency","Accounts","Opening cents","Issued cents","Voided cents","Payment cents","Payment reversal cents","Credit cents","Credit reversal cents",
      "Change cents","Closing cents","Later change cents","Current balance at observation cents","Variance count","Late recorded count"],
    ...report.recordedTotals.map(r=>[r.currency,r.accounts,r.openingCents,r.issuedCents,r.voidedCents,r.paymentCents,r.paymentReversalCents,r.creditCents,r.creditReversalCents,
      r.periodChangeCents,r.closingCents,r.laterChangeCents,r.currentBalanceCents,r.exceptionCount,r.lateRecordedCount])];
}
