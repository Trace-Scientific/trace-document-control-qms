import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { PlatformAuthorizationContext } from "./authorization";
import { caseScopeFields,evidenceHash,latestCaseEvent,lockCaseCustomer,readCaseSource,requireAccountingManage,requireAccountingRead,requireCaseSandbox,type CaseScope } from "./quickbooks-exception-cases";
import { LocalReconciliationNotFound } from "./quickbooks-local-reconciliation";
import { readStatementMappingEvidence,type StatementRow } from "./quickbooks-statement-comparison";
import { SubscriptionConflictError,SubscriptionValidationError,writePlatformAudit } from "./subscriptions";

const methods=z.enum(["STATEMENT_RECHECK","CORRECTION_HANDOFF","EXPORT_RECOVERY"]);
const decisions=z.enum(["VERIFY_LOCAL_EVIDENCE","RETURN_FOR_FOLLOWUP","WITHDRAW"]);
type Method=z.infer<typeof methods>;
const fields={evidenceDigest:z.string().regex(/^[a-f0-9]{64}$/),submissionKey:z.string().uuid(),reason:z.string().trim().min(1).max(1000),confirmed:z.literal(true)};
export const remediationMutation=z.discriminatedUnion("action",[
  z.object({...caseScopeFields,...fields,action:z.literal("PREPARE"),method:methods,expectedSequence:z.number().int().min(0).max(2147483646)}).strict(),
  z.object({...caseScopeFields,...fields,action:z.literal("DECIDE"),packetId:z.string().uuid(),decision:decisions}).strict(),
]);
type Mutation=z.infer<typeof remediationMutation>;
export const remediationRead=z.object({...caseScopeFields,ordinal:z.coerce.number().int().min(0).max(6000),mode:z.enum(["preview","history","record"]),
  method:methods.optional(),packetId:z.string().uuid().optional(),page:z.coerce.number().int().min(1).max(200).default(1),format:z.literal("csv").optional()}).strict();
type Comparison={id:string;coverage:string;recordedAt:Date;comparisonDigest:string;mappingDigest:string|null;exceptionCount:number;rows:StatementRow[]};
type Followup=Omit<Comparison,"rows">;
export function matchRemediationRow(original:StatementRow,rows:StatementRow[]){
  const matches=rows.filter(r=>r.referenceDigest===original.referenceDigest&&r.kind===original.kind);
  if(matches.length!==1)return null;
  const [r]=matches;
  return r.flags.length===0&&r.sourceLine!==null&&r.localStatus==="ISSUED"&&r.localRecordId&&r.invoiceId&&
    r.sourceCents!==null&&r.sourceCurrency!==null&&r.sourceCents===r.localCents&&r.sourceCurrency===r.localCurrency&&
    (!original.localRecordId||original.localRecordId===r.localRecordId)&&(!original.invoiceId||original.invoiceId===r.invoiceId)?r:null;
}
const scopeSql=(s:CaseScope)=>Prisma.sql`p."connectionId"=${s.connectionId}::uuid AND p."customerAccountId"=${s.customerAccountId}::uuid
  AND p."sourceKind"=${s.sourceKind} AND p."sourceId"=${s.sourceId}::uuid AND p."rowOrdinal"=${s.ordinal}`;
const joins=Prisma.sql`FROM "CommercialAccountingRemediationPacket" p LEFT JOIN "CommercialAccountingRemediationDecision" d ON d."packetId"=p."id"`;
async function latestPacket(tx:Prisma.TransactionClient,s:CaseScope){
  const [p]=await tx.$queryRaw<{id:string;sequence:number;decisionId:string|null;evidenceDigest:string;decision:string|null}[]>(Prisma.sql`
    SELECT p."id",p."sequence",d."id" AS "decisionId",p."evidenceDigest",d."decision" ${joins} WHERE ${scopeSql(s)} ORDER BY p."sequence" DESC LIMIT 1`);
  return p??null;
}
export async function previewRemediation(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,s:CaseScope,method:Method){
  requireAccountingRead(context);
  const source=await readCaseSource(tx,s),event=await latestCaseEvent(tx,s);
  if((method==="EXPORT_RECOVERY")!==(s.sourceKind!=="STATEMENT_EXCEPTION"))throw new SubscriptionValidationError("Remediation method does not match case source");
  const blockers:string[]=[];
  if(event?.state!=="OPEN")blockers.push("OPEN_ASSIGNED_CASE_REQUIRED");
  const [{asOf,liveFactsDigest,eligible}]=await tx.$queryRaw<{asOf:Date;liveFactsDigest:string;eligible:boolean}[]>`
    SELECT CURRENT_TIMESTAMP AS "asOf",accounting_remediation_live_digest(${s.connectionId}::uuid,${s.customerAccountId}::uuid,${s.sourceKind},${s.sourceId}::uuid) AS "liveFactsDigest",
      accounting_statement_reviewer_active(${event?.ownerIdentityId??null}::uuid,${event?.ownerMembershipId??null}::uuid) AS eligible`;
  if(!eligible)blockers.push("ELIGIBLE_ACCOUNTING_OWNER_REQUIRED");
  let followup:Followup|null=null,row:StatementRow|null=null,mappingDigest:string|null=null,rehearsalId:string|null=null;
  if(s.sourceKind!=="STATEMENT_EXCEPTION"){
    if(source.state!=="SUCCEEDED"||source.active)blockers.push(s.sourceKind==="INVOICE_EXPORT"?"SUCCESSFUL_INVOICE_EXPORT_AND_MAPPINGS_REQUIRED":"SUCCESSFUL_CUSTOMER_EXPORT_AND_MAPPING_REQUIRED");
  }else{
    const [original]=await tx.$queryRaw<{recordedAt:Date}[]>`SELECT "recordedAt" FROM "CommercialAccountingStatementComparison" WHERE "id"=${s.sourceId}::uuid`;
    const [candidate]=await tx.$queryRaw<Comparison[]>`
      SELECT "id","coverage","recordedAt","comparisonDigest","result"->>'mappingDigest' AS "mappingDigest","exceptionCount","result"->'rows' AS rows
      FROM "CommercialAccountingStatementComparison" WHERE "connectionId"=${s.connectionId}::uuid AND "customerAccountId"=${s.customerAccountId}::uuid
      ORDER BY "recordedAt" DESC,"id" LIMIT 1`;
    const live=await readStatementMappingEvidence(tx,s.connectionId,s.customerAccountId);
    mappingDigest=live.mappingDigest;
    if(!candidate||candidate.id===s.sourceId||candidate.recordedAt<=original.recordedAt)blockers.push("NEWER_STATEMENT_COMPARISON_REQUIRED");
    if(candidate){
      const {rows,...header}=candidate;
      followup=header;
      if(candidate.coverage!=="COMPLETE_MAPPED_CUSTOMER"||candidate.exceptionCount!==0)blockers.push("COMPLETE_CLEAN_STATEMENT_REQUIRED");
      if(!live.customerMapped||!candidate.mappingDigest||candidate.mappingDigest!==mappingDigest)blockers.push("FOLLOWUP_MAPPING_EVIDENCE_STALE");
      row=source.row?matchRemediationRow(source.row,rows):null;
      if(!row)blockers.push("EXACT_CLEAN_TRANSACTION_MATCH_REQUIRED");
    }
    if(source.reviewAction==="PROPOSE_PLAN")blockers.push("PENDING_STATEMENT_PLAN_DECISION");
    const pending=await tx.$queryRaw<{id:string}[]>`
      SELECT r."id" FROM "CommercialAccountingCorrectionRehearsal" r LEFT JOIN "CommercialAccountingCorrectionRehearsalDecision" d ON d."rehearsalId"=r."id"
      WHERE r."comparisonId"=${s.sourceId}::uuid AND r."rowOrdinal"=${s.ordinal} AND d."id" IS NULL LIMIT 1`;
    if(pending.length)blockers.push("PENDING_SIMULATION_REVIEW");
    if(method==="CORRECTION_HANDOFF"){
      const [rehearsal]=await tx.$queryRaw<{id:string;reviewedAt:Date}[]>`
        SELECT r."id",d."recordedAt" AS "reviewedAt" FROM "CommercialAccountingCorrectionRehearsal" r
        JOIN "CommercialAccountingCorrectionRehearsalDecision" d ON d."rehearsalId"=r."id"
        WHERE r."comparisonId"=${s.sourceId}::uuid AND r."rowOrdinal"=${s.ordinal} AND r."caseEventId"=${event?.id??null}::uuid
          AND r."approvalId"=${source.reviewId}::uuid AND d."decision"='ACKNOWLEDGE_SIMULATION' ORDER BY d."recordedAt" DESC,d."id" LIMIT 1`;
      if(!rehearsal||source.reviewAction!=="APPROVE_PLAN")blockers.push("ACKNOWLEDGED_CURRENT_CASE_SIMULATION_REQUIRED");
      else{
        rehearsalId=rehearsal.id;
        if(!followup||followup.recordedAt<=rehearsal.reviewedAt)blockers.push("STATEMENT_AFTER_SIMULATION_REVIEW_REQUIRED");
      }
    }
  }
  const base={connectionId:s.connectionId,customerAccountId:s.customerAccountId,sourceKind:s.sourceKind,sourceId:s.sourceId,ordinal:s.ordinal,
    method,caseEventId:event?.id??null,ownerIdentityId:event?.ownerIdentityId??null,ownerMembershipId:event?.ownerMembershipId??null,
    sourceDigest:source.sourceDigest,sourceReviewId:source.reviewId,originalRow:source.row,sourceState:source.state,sourceFlags:source.flags,
    followup,followupRow:row,followupComparisonId:followup?.id??null,followupOrdinal:row?.ordinal??null,mappingDigest,liveFactsDigest,rehearsalId,
    blockers,ready:blockers.length===0,ledgerMutation:false as const,providerRequestsMade:false as const,providerVerified:false as const};
  return {...base,evidenceDigest:evidenceHash(base),observedAt:asOf.toISOString()};
}
export type RemediationSnapshot=Awaited<ReturnType<typeof previewRemediation>>;
type Decision={id:string;decision:z.infer<typeof decisions>;reason:string;actorIdentityId:string;actorMembershipId:string;recordedAt:Date};
type Packet={id:string;sequence:number;evidenceDigest:string;snapshot:RemediationSnapshot;reason:string;actorIdentityId:string;actorMembershipId:string;recordedAt:Date;decision:Decision|null};
const columns=Prisma.sql`p."id",p."sequence",p."evidenceDigest",p."snapshot",p."reason",p."actorIdentityId",p."actorMembershipId",p."recordedAt",
  CASE WHEN d."id" IS NULL THEN NULL ELSE jsonb_build_object('id',d."id",'decision',d."decision",'reason',d."reason",'actorIdentityId',d."actorIdentityId",
    'actorMembershipId',d."actorMembershipId",'recordedAt',d."recordedAt") END AS decision`;
export async function readRemediation(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,s:CaseScope,id:string){
  requireAccountingRead(context);await readCaseSource(tx,s);
  const [p]=await tx.$queryRaw<Packet[]>(Prisma.sql`SELECT ${columns} ${joins} WHERE ${scopeSql(s)} AND p."id"=${id}::uuid`);
  if(!p)throw new LocalReconciliationNotFound("Remediation packet unavailable");
  return p;
}
export async function remediationHistory(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,s:CaseScope,page:number){
  requireAccountingRead(context);await readCaseSource(tx,s);
  const rows=await tx.$queryRaw<Packet[]>(Prisma.sql`SELECT ${columns} ${joins} WHERE ${scopeSql(s)} ORDER BY p."sequence" DESC LIMIT 51 OFFSET ${(page-1)*50}`);
  return {rows:rows.slice(0,50),hasMore:rows.length>50,actorIdentityId:context.platformIdentityId,actorMembershipId:context.platformMembershipId};
}
export type RemediationHistory=Awaited<ReturnType<typeof remediationHistory>>;
export async function remediationPreview(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,s:CaseScope,method:Method){
  const snapshot=await previewRemediation(tx,context,s,method),latest=await latestPacket(tx,s);
  return {snapshot,latest};
}
export type RemediationPreview=Awaited<ReturnType<typeof remediationPreview>>;
export function validateRemediationDecision(decision:z.infer<typeof decisions>,actor:string,member:string,preparer:string,preparedMember:string){
  if(decision==="WITHDRAW"?(actor!==preparer||member!==preparedMember):actor===preparer)throw new SubscriptionConflictError("Independent reviewer or original preparer for withdrawal required");
}
export async function recordRemediation(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,input:Mutation){
  requireAccountingManage(context);await lockCaseCustomer(tx,input.customerAccountId);await readCaseSource(tx,input);
  const actor=context.platformIdentityId,member=context.platformMembershipId;
  if(input.action==="PREPARE"){
    const [replay]=await tx.$queryRaw<{id:string;sequence:number;snapshot:RemediationSnapshot;reason:string;actorIdentityId:string;actorMembershipId:string}[]>`
      SELECT "id","sequence","snapshot","reason","actorIdentityId","actorMembershipId" FROM "CommercialAccountingRemediationPacket" WHERE "submissionKey"=${input.submissionKey}::uuid`;
    if(replay){
      const s=replay.snapshot;
      if(s.connectionId!==input.connectionId||s.customerAccountId!==input.customerAccountId||s.sourceKind!==input.sourceKind||s.sourceId!==input.sourceId||s.ordinal!==input.ordinal
        ||s.method!==input.method||s.evidenceDigest!==input.evidenceDigest||replay.sequence!==input.expectedSequence+1||replay.reason!==input.reason||replay.actorIdentityId!==actor||replay.actorMembershipId!==member)
        throw new SubscriptionConflictError("Remediation submission key already used");
      return {id:replay.id};
    }
    const {snapshot,latest}=await remediationPreview(tx,context,input,input.method);
    if(!snapshot.ready||snapshot.evidenceDigest!==input.evidenceDigest||snapshot.ownerIdentityId!==actor||snapshot.ownerMembershipId!==member)
      throw new SubscriptionConflictError("Current ready remediation evidence and assigned owner required");
    if((latest?.sequence??0)!==input.expectedSequence||latest&&!latest.decisionId)throw new SubscriptionConflictError("Remediation revision changed or prior packet awaits decision");
    if(latest?.decision==="VERIFY_LOCAL_EVIDENCE"&&latest.evidenceDigest===snapshot.evidenceDigest)throw new SubscriptionConflictError("Identical evidence was already verified");
    const [saved]=await tx.$queryRaw<{id:string}[]>`
      INSERT INTO "CommercialAccountingRemediationPacket" ("connectionId","customerAccountId","sourceKind","sourceId","rowOrdinal","sequence","caseEventId","method","followupComparisonId","followupOrdinal","rehearsalId",
        "evidenceDigest","snapshot","submissionKey","reason","actorIdentityId","actorMembershipId")
      VALUES (${input.connectionId}::uuid,${input.customerAccountId}::uuid,${input.sourceKind},${input.sourceId}::uuid,${input.ordinal},${input.expectedSequence+1},${snapshot.caseEventId}::uuid,${input.method},
        ${snapshot.followupComparisonId}::uuid,${snapshot.followupOrdinal}::integer,${snapshot.rehearsalId}::uuid,${snapshot.evidenceDigest},${JSON.stringify(snapshot)}::jsonb,${input.submissionKey}::uuid,${input.reason},${actor}::uuid,${member}::uuid)
      ON CONFLICT DO NOTHING RETURNING "id"`;
    if(!saved)throw new SubscriptionConflictError("Remediation changed; refresh");
    await writePlatformAudit(tx,context,"accounting.remediation.prepared","CommercialAccountingRemediationPacket",saved.id,input.reason,
      {connectionId:input.connectionId,customerAccountId:input.customerAccountId,sourceKind:input.sourceKind,sourceId:input.sourceId,ordinal:input.ordinal,
        caseEventId:snapshot.caseEventId,method:input.method,followupComparisonId:snapshot.followupComparisonId,rehearsalId:snapshot.rehearsalId,evidenceDigest:snapshot.evidenceDigest,providerVerified:false});
    return saved;
  }
  const packet=await readRemediation(tx,context,input,input.packetId);
  const [replay]=await tx.$queryRaw<(Decision&{packetId:string;evidenceDigest:string})[]>`
    SELECT * FROM "CommercialAccountingRemediationDecision" WHERE "submissionKey"=${input.submissionKey}::uuid`;
  if(replay){
    if(replay.packetId!==packet.id||replay.evidenceDigest!==input.evidenceDigest||replay.decision!==input.decision||replay.reason!==input.reason||replay.actorIdentityId!==actor||replay.actorMembershipId!==member)
      throw new SubscriptionConflictError("Remediation decision key already used");
    return {id:replay.id};
  }
  validateRemediationDecision(input.decision,actor,member,packet.actorIdentityId,packet.actorMembershipId);
  if(packet.decision||packet.evidenceDigest!==input.evidenceDigest)throw new SubscriptionConflictError("Remediation packet changed; refresh");
  if(input.decision==="VERIFY_LOCAL_EVIDENCE"){
    const current=await previewRemediation(tx,context,input,packet.snapshot.method);
    if(!current.ready||current.evidenceDigest!==packet.evidenceDigest)throw new SubscriptionConflictError("Remediation evidence is stale; return for follow-up");
  }
  const [saved]=await tx.$queryRaw<{id:string}[]>`
    INSERT INTO "CommercialAccountingRemediationDecision" ("packetId","submissionKey","evidenceDigest","decision","reason","actorIdentityId","actorMembershipId")
    VALUES (${packet.id}::uuid,${input.submissionKey}::uuid,${input.evidenceDigest},${input.decision},${input.reason},${actor}::uuid,${member}::uuid) ON CONFLICT DO NOTHING RETURNING "id"`;
  if(!saved)throw new SubscriptionConflictError("Remediation decision changed; refresh");
  await writePlatformAudit(tx,context,"accounting.remediation.decided","CommercialAccountingRemediationPacket",packet.id,input.reason,
    {decisionId:saved.id,decision:input.decision,connectionId:input.connectionId,customerAccountId:input.customerAccountId,sourceKind:input.sourceKind,sourceId:input.sourceId,
      ordinal:input.ordinal,evidenceDigest:input.evidenceDigest,providerVerified:false,ledgerMutation:false});
  return saved;
}
export function remediationCsv(p:Packet){
  const s=p.snapshot;
  return [["Local sandbox remediation verification — not provider certification"],["Packet",p.id,"Sequence",p.sequence,"Method",s.method,"Decision",p.decision?.decision],
    ["Connection",s.connectionId,"Customer",s.customerAccountId,"Source",s.sourceKind,"Source id",s.sourceId,"Ordinal",s.ordinal],
    ["Case event",s.caseEventId,"Source review",s.sourceReviewId,"Simulation",s.rehearsalId],["Recheck comparison",s.followupComparisonId,"Row",s.followupOrdinal],
    ["Evidence SHA-256",s.evidenceDigest,"Live facts SHA-256",s.liveFactsDigest,"Mapping SHA-256",s.mappingDigest],
    ["Original flags",s.sourceFlags.join(";"),"Original source cents",s.originalRow?.sourceCents,"Original local cents",s.originalRow?.localCents],
    ["Rechecked currency",s.followupRow?.sourceCurrency,"Rechecked source cents",s.followupRow?.sourceCents,"Rechecked local cents",s.followupRow?.localCents],
    ["Recorded UTC",p.recordedAt,"Decision UTC",p.decision?.recordedAt,"Provider verified",false,"Ledger mutation",false,"Provider requests",false]];
}

export function countHistoricalRemediation(work:readonly {comparisonId:string|null;ordinal:number|null}[],verified:readonly {sourceId:string;ordinal:number}[]){
  const verifiedKeys=new Set(verified.map(r=>r.sourceId+":"+r.ordinal));
  const historicalOutstanding=work.filter(r=>!verifiedKeys.has(r.comparisonId+":"+r.ordinal)).length;
  return {historicalOutstanding,historicalRemediated:work.length-historicalOutstanding};
}

// Only the latest independently verified packet whose case was subsequently acknowledged
// and whose exact later comparison and live mapping facts remain current can remove a
// historical review from the local closeout blocker count. It never removes original flags.
export async function currentVerifiedStatementRemediations(tx:Prisma.TransactionClient,scope:{connectionId:string;customerAccountId:string},mappingDigest:string,latestComparisonId:string|null){
  if(!latestComparisonId)return [];
  const [{liveFactsDigest}]=await tx.$queryRaw<{liveFactsDigest:string}[]>`
    SELECT accounting_remediation_live_digest(${scope.connectionId}::uuid,${scope.customerAccountId}::uuid,'STATEMENT_EXCEPTION',NULL::uuid) AS "liveFactsDigest"`;
  return tx.$queryRaw<{sourceId:string;ordinal:number;packetId:string;decisionId:string}[]>`
    WITH latest AS (SELECT DISTINCT ON ("sourceId","rowOrdinal") * FROM "CommercialAccountingRemediationPacket"
      WHERE "connectionId"=${scope.connectionId}::uuid AND "customerAccountId"=${scope.customerAccountId}::uuid AND "sourceKind"='STATEMENT_EXCEPTION'
      ORDER BY "sourceId","rowOrdinal","sequence" DESC)
    SELECT p."sourceId",p."rowOrdinal" AS ordinal,p."id" AS "packetId",d."id" AS "decisionId" FROM latest p
    JOIN "CommercialAccountingRemediationDecision" d ON d."packetId"=p."id" AND d."decision"='VERIFY_LOCAL_EVIDENCE'
    JOIN "CommercialAccountingExceptionCaseEvent" e ON e."id"=p."caseEventId"
    JOIN LATERAL (SELECT "id","sequence","state","ownerIdentityId","ownerMembershipId","action","recordedAt" FROM "CommercialAccountingExceptionCaseEvent"
      WHERE "connectionId"=p."connectionId" AND "customerAccountId"=p."customerAccountId" AND "sourceKind"=p."sourceKind" AND "sourceId"=p."sourceId" AND "rowOrdinal"=p."rowOrdinal"
      ORDER BY "sequence" DESC LIMIT 1) current_case ON true
    LEFT JOIN LATERAL (SELECT "id" FROM "CommercialAccountingStatementReview" WHERE "comparisonId"=p."sourceId" AND "rowOrdinal"=p."rowOrdinal"
      ORDER BY "sequence" DESC LIMIT 1) current_review ON true
    WHERE current_case."sequence"=e."sequence"+1 AND current_case."action"='ACKNOWLEDGE' AND current_case."state"='ACKNOWLEDGED'
      AND current_case."recordedAt">=d."recordedAt" AND ROW(current_case."ownerIdentityId",current_case."ownerMembershipId")=ROW(e."ownerIdentityId",e."ownerMembershipId")
      AND current_review."id"::text IS NOT DISTINCT FROM p."snapshot"->>'sourceReviewId'
      AND p."followupComparisonId"=${latestComparisonId}::uuid AND p."snapshot"->>'mappingDigest'=${mappingDigest}
      AND p."snapshot"->>'liveFactsDigest'=${liveFactsDigest}
    ORDER BY p."sourceId",p."rowOrdinal"`;
}
export async function latestRemediationRegister(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,scope:{connectionId:string;customerAccountId?:string}){
  requireAccountingRead(context);await requireCaseSandbox(tx,scope.connectionId,scope.customerAccountId);
  const rows=await tx.$queryRaw<{id:string;customerAccountId:string;sourceKind:CaseScope["sourceKind"];sourceId:string;ordinal:number;sequence:number;method:Method;decision:string|null;recordedAt:Date;decisionAt:Date|null;caseEventId?:string;rehearsalId?:string|null}[]>(Prisma.sql`
    WITH latest AS (SELECT DISTINCT ON ("sourceKind","sourceId","rowOrdinal") * FROM "CommercialAccountingRemediationPacket" WHERE "connectionId"=${scope.connectionId}::uuid
      ${scope.customerAccountId?Prisma.sql`AND "customerAccountId"=${scope.customerAccountId}::uuid`:Prisma.empty} ORDER BY "sourceKind","sourceId","rowOrdinal","sequence" DESC)
    SELECT p."id",p."customerAccountId",p."sourceKind",p."sourceId",p."rowOrdinal" AS ordinal,p."sequence",p."method",d."decision",p."recordedAt",d."recordedAt" AS "decisionAt",p."caseEventId",p."rehearsalId"
    FROM latest p LEFT JOIN "CommercialAccountingRemediationDecision" d ON d."packetId"=p."id" ORDER BY p."recordedAt" DESC,p."id" LIMIT 10001`);
  if(rows.length>10000)throw new SubscriptionValidationError("More than 10,000 remediation cases; narrow by customer");
  return rows;
}
