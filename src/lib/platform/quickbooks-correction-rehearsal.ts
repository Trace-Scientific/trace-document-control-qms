import { Prisma } from "@prisma/client";
import { z } from "zod";
import { ledgerEvents } from "@/lib/billing/client-statement";
import type { PlatformAuthorizationContext } from "./authorization";
import { evidenceHash,latestCaseEvent,lockCaseCustomer,readCaseSource,requireAccountingManage,requireAccountingRead,type CaseScope } from "./quickbooks-exception-cases";
import { LocalReconciliationNotFound } from "./quickbooks-local-reconciliation";
import { readStatementMappingEvidence,type LocalStatementRow,type StatementRow } from "./quickbooks-statement-comparison";
import { SubscriptionConflictError,SubscriptionValidationError,writePlatformAudit } from "./subscriptions";

const strategy=z.enum(["REVIEW_ONLY","REHEARSE_REVERSAL","REHEARSE_REPLACEMENT"]);
const decision=z.enum(["ACKNOWLEDGE_SIMULATION","RETURN_FOR_FOLLOWUP"]);
const scopeFields={connectionId:z.string().uuid(),customerAccountId:z.string().uuid(),comparisonId:z.string().uuid(),ordinal:z.number().int().min(1).max(6000)};
type Scope=z.infer<z.ZodObject<typeof scopeFields>>;
type Strategy=z.infer<typeof strategy>;
const submission={evidenceDigest:z.string().regex(/^[a-f0-9]{64}$/),submissionKey:z.string().uuid(),reason:z.string().trim().min(1).max(1000),confirmed:z.literal(true)};
export const rehearsalMutation=z.discriminatedUnion("action",[
  z.object({...scopeFields,...submission,action:z.literal("PREPARE"),strategy}).strict(),
  z.object({...scopeFields,...submission,action:z.literal("DECIDE"),rehearsalId:z.string().uuid(),decision}).strict(),
]);
type Mutation=z.infer<typeof rehearsalMutation>;
export const rehearsalRead=z.object({...scopeFields,ordinal:z.coerce.number().int().min(1).max(6000),mode:z.enum(["preview","history","record"]),
  strategy:strategy.optional(),rehearsalId:z.string().uuid().optional(),page:z.coerce.number().int().min(1).max(200).default(1),format:z.literal("csv").optional()}).strict();
const cs=(s:Scope):CaseScope=>({connectionId:s.connectionId,customerAccountId:s.customerAccountId,sourceId:s.comparisonId,sourceKind:"STATEMENT_EXCEPTION",ordinal:s.ordinal});
type InvoiceEvidence={id:string;status:string;currency:string;baseAmountCents:number;balanceCents:string;ledgerDigest:string};
type MappedEvidence=Pick<LocalStatementRow,"recordId"|"invoiceId"|"kind"|"currency"|"amountCents"|"status"|"reversed">;
export function projectCorrection(row:StatementRow,mapped:MappedEvidence|null,invoice:InvoiceEvidence|null,method:Strategy,fresh:boolean){
  const blockers:string[]=[];
  if(!fresh)blockers.push("STATEMENT_MAPPING_EVIDENCE_STALE");
  if(!invoice)blockers.push("LOCAL_INVOICE_REQUIRED");
  const before=invoice?.status==="ISSUED"?Number(invoice.balanceCents):null;
  let after:number|null=null;
  if(method==="REVIEW_ONLY")after=before;
  else{
    const exact=(row.kind==="PAYMENT"||row.kind==="CREDIT")&&mapped&&invoice&&mapped.recordId===row.localRecordId&&mapped.invoiceId===row.invoiceId
      &&mapped.kind===row.kind&&mapped.currency===row.localCurrency&&mapped.amountCents===row.localCents&&!mapped.reversed
      &&mapped.amountCents>0&&invoice.status==="ISSUED"&&invoice.currency===mapped.currency;
    if(!exact)blockers.push("CURRENT_ACTIVE_MAPPED_PAYMENT_OR_CREDIT_REQUIRED");
    else{
      blockers.push("PROVIDER_LINKED_ENTRY_REQUIRES_SEPARATE_CORRECTION");
      const replacement=method==="REHEARSE_REPLACEMENT";
      if(replacement&&(row.sourceCurrency!==invoice.currency||row.sourceCents===null||row.sourceCents<=0||row.flags.includes("INVOICE_LINK_MISMATCH")))blockers.push("VALID_SAME_CURRENCY_REPLACEMENT_REQUIRED");
      else{
        const projected=before!+mapped.amountCents-(replacement?row.sourceCents!:0);
        if(!Number.isSafeInteger(projected)||projected<0||projected>invoice.baseAmountCents)blockers.push("HYPOTHETICAL_BALANCE_OUT_OF_RANGE");
        else if(fresh)after=projected;
      }
    }
  }
  return {beforeCents:before,afterCents:after,deltaCents:before===null||after===null?null:after-before,blockers};
}
export async function previewCorrection(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,s:Scope,method:Strategy){
  requireAccountingRead(context);
  const source=await readCaseSource(tx,cs(s)),latest=await latestCaseEvent(tx,cs(s));
  if(!source.row||source.reviewAction!=="APPROVE_PLAN"||!source.reviewId||latest?.state!=="OPEN")
    throw new SubscriptionConflictError("Current independently approved statement plan and open assigned case required");
  const [{eligible,asOf}]=await tx.$queryRaw<{eligible:boolean;asOf:Date}[]>`
    SELECT accounting_statement_reviewer_active(${latest.ownerIdentityId}::uuid,${latest.ownerMembershipId}::uuid) AS eligible,CURRENT_TIMESTAMP AS "asOf"`;
  if(!eligible)throw new SubscriptionConflictError("Reassign case to an eligible owner first");
  const {local,mappingDigest,customerMapped}=await readStatementMappingEvidence(tx,s.connectionId,s.customerAccountId);
  const row=source.row;
  const match=local.find(r=>r.recordId===row.localRecordId&&r.invoiceId===row.invoiceId&&r.kind===row.kind);
  const mapped:MappedEvidence|null=match?{recordId:match.recordId,invoiceId:match.invoiceId,kind:match.kind,currency:match.currency,amountCents:match.amountCents,status:match.status,reversed:match.reversed}:null;
  let invoice:InvoiceEvidence|null=null;
  if(row.invoiceId){
    const [i]=await tx.$queryRaw<Omit<InvoiceEvidence,"ledgerDigest">[]>`
      SELECT "id","status","currency","baseAmountCents",commercial_invoice_remaining("id")::text AS "balanceCents" FROM "CommercialInvoice"
      WHERE "id"=${row.invoiceId}::uuid AND "customerAccountId"=${s.customerAccountId}::uuid`;
    if(i){
      const events=await tx.$queryRaw<unknown[]>(Prisma.sql`
        SELECT id,kind,currency,"effectiveAt","recordedAt",amount::text AS "amountCents"
        FROM (${ledgerEvents(s.customerAccountId,undefined,true)}) e WHERE "invoiceId"=${i.id} ORDER BY id LIMIT 20001`);
      if(events.length>20000)throw new SubscriptionValidationError("Invoice ledger evidence exceeds 20,000 events");
      invoice={...i,ledgerDigest:evidenceHash(events)};
    }
  }
  const base={connectionId:s.connectionId,customerAccountId:s.customerAccountId,comparisonId:s.comparisonId,ordinal:s.ordinal,
    caseEventId:latest.id,approvalId:source.reviewId,ownerIdentityId:latest.ownerIdentityId,ownerMembershipId:latest.ownerMembershipId,strategy:method,
    sourceDigest:source.sourceDigest,comparisonDigest:source.comparisonDigest,mappingDigest,recordedMappingDigest:source.mappingDigest,row,mapped,invoice,
    ...projectCorrection(row,mapped,invoice,method,customerMapped&&source.mappingDigest===mappingDigest),
    executionEnabled:false as const,ledgerMutation:false as const,providerRequestsMade:false as const};
  return {...base,evidenceDigest:evidenceHash(base),observedAt:asOf.toISOString()};
}
export type CorrectionSnapshot=Awaited<ReturnType<typeof previewCorrection>>;
type Decision={id:string;decision:z.infer<typeof decision>;reason:string;actorIdentityId:string;actorMembershipId:string;recordedAt:Date};
type Rehearsal={id:string;strategy:Strategy;evidenceDigest:string;snapshot:CorrectionSnapshot;reason:string;actorIdentityId:string;actorMembershipId:string;recordedAt:Date;decision:Decision|null};
const columns=Prisma.sql`r."id",r."strategy",r."evidenceDigest",r."snapshot",r."reason",r."actorIdentityId",r."actorMembershipId",r."recordedAt",
  CASE WHEN d."id" IS NULL THEN NULL ELSE jsonb_build_object('id',d."id",'decision',d."decision",'reason',d."reason",'actorIdentityId',d."actorIdentityId",
    'actorMembershipId',d."actorMembershipId",'recordedAt',d."recordedAt") END AS decision`;
const scope= (s:Scope)=>Prisma.sql`s."connectionId"=${s.connectionId}::uuid AND s."customerAccountId"=${s.customerAccountId}::uuid AND r."comparisonId"=${s.comparisonId}::uuid AND r."rowOrdinal"=${s.ordinal}`;
const joins=Prisma.sql`FROM "CommercialAccountingCorrectionRehearsal" r JOIN "CommercialAccountingStatementComparison" s ON s."id"=r."comparisonId"
  LEFT JOIN "CommercialAccountingCorrectionRehearsalDecision" d ON d."rehearsalId"=r."id"`;
export async function readRehearsal(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,s:Scope,id:string){
  requireAccountingRead(context);await readCaseSource(tx,cs(s));
  const [row]=await tx.$queryRaw<Rehearsal[]>(Prisma.sql`SELECT ${columns} ${joins} WHERE ${scope(s)} AND r."id"=${id}::uuid`);
  if(!row)throw new LocalReconciliationNotFound("Correction simulation unavailable");
  return row;
}
export async function rehearsalHistory(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,s:Scope,page:number){
  requireAccountingRead(context);await readCaseSource(tx,cs(s));
  const rows=await tx.$queryRaw<Rehearsal[]>(Prisma.sql`SELECT ${columns} ${joins} WHERE ${scope(s)}
    ORDER BY r."recordedAt" DESC,r."id" LIMIT 51 OFFSET ${(page-1)*50}`);
  return {rows:rows.slice(0,50),hasMore:rows.length>50,actorIdentityId:context.platformIdentityId,actorMembershipId:context.platformMembershipId};
}
export type RehearsalHistory=Awaited<ReturnType<typeof rehearsalHistory>>;
export function requireIndependentSimulation(actor:string,preparer:string){if(actor===preparer)throw new SubscriptionConflictError("Independent simulation reviewer required");}
export async function recordCorrection(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,input:Mutation){
  requireAccountingManage(context);await lockCaseCustomer(tx,input.customerAccountId);await readCaseSource(tx,cs(input));
  const actor=context.platformIdentityId,member=context.platformMembershipId;
  if(input.action==="PREPARE"){
    const [replay]=await tx.$queryRaw<{id:string;snapshot:CorrectionSnapshot;reason:string;actorIdentityId:string;actorMembershipId:string}[]>`
      SELECT "id","snapshot","reason","actorIdentityId","actorMembershipId" FROM "CommercialAccountingCorrectionRehearsal" WHERE "submissionKey"=${input.submissionKey}::uuid`;
    if(replay){
      const s=replay.snapshot;
      if(s.connectionId!==input.connectionId||s.customerAccountId!==input.customerAccountId||s.comparisonId!==input.comparisonId||s.ordinal!==input.ordinal
        ||s.strategy!==input.strategy||s.evidenceDigest!==input.evidenceDigest||replay.reason!==input.reason||replay.actorIdentityId!==actor||replay.actorMembershipId!==member)
        throw new SubscriptionConflictError("Simulation submission key already used");
      return {id:replay.id};
    }
    const snapshot=await previewCorrection(tx,context,input,input.strategy);
    if(snapshot.ownerIdentityId!==actor||snapshot.ownerMembershipId!==member)throw new SubscriptionConflictError("Only the current case owner may prepare a simulation");
    if(snapshot.evidenceDigest!==input.evidenceDigest)throw new SubscriptionConflictError("Correction evidence changed; refresh preview");
    const pending=await tx.$queryRaw<{id:string}[]>(Prisma.sql`SELECT r."id" ${joins} WHERE ${scope(input)} AND d."id" IS NULL LIMIT 1`);
    if(pending.length)throw new SubscriptionConflictError("Prior simulation awaits independent review");
    const remediation=await tx.$queryRaw<{id:string}[]>`
      SELECT p."id" FROM "CommercialAccountingRemediationPacket" p LEFT JOIN "CommercialAccountingRemediationDecision" d ON d."packetId"=p."id"
      WHERE p."sourceKind"='STATEMENT_EXCEPTION' AND p."sourceId"=${input.comparisonId}::uuid AND p."rowOrdinal"=${input.ordinal}
        AND (d."id" IS NULL OR (p."caseEventId"=${snapshot.caseEventId}::uuid AND d."decision"='VERIFY_LOCAL_EVIDENCE')) LIMIT 1`;
    if(remediation.length)throw new SubscriptionConflictError("Complete pending remediation or reopen follow-up before another simulation");
    const [saved]=await tx.$queryRaw<{id:string}[]>`
      INSERT INTO "CommercialAccountingCorrectionRehearsal" ("comparisonId","rowOrdinal","caseEventId","approvalId","submissionKey","strategy","evidenceDigest","snapshot","reason","actorIdentityId","actorMembershipId")
      VALUES (${input.comparisonId}::uuid,${input.ordinal},${snapshot.caseEventId}::uuid,${snapshot.approvalId}::uuid,${input.submissionKey}::uuid,
        ${input.strategy},${snapshot.evidenceDigest},${JSON.stringify(snapshot)}::jsonb,${input.reason},${actor}::uuid,${member}::uuid) ON CONFLICT DO NOTHING RETURNING "id"`;
    if(!saved)throw new SubscriptionConflictError("Simulation changed; refresh");
    await writePlatformAudit(tx,context,"accounting.correction.rehearsal.recorded","CommercialAccountingCorrectionRehearsal",saved.id,input.reason,
      {connectionId:input.connectionId,customerAccountId:input.customerAccountId,comparisonId:input.comparisonId,ordinal:input.ordinal,
        caseEventId:snapshot.caseEventId,approvalId:snapshot.approvalId,evidenceDigest:snapshot.evidenceDigest,strategy:input.strategy,executionEnabled:false});
    return saved;
  }
  const record=await readRehearsal(tx,context,input,input.rehearsalId);
  const [replay]=await tx.$queryRaw<(Decision&{rehearsalId:string;evidenceDigest:string})[]>`
    SELECT * FROM "CommercialAccountingCorrectionRehearsalDecision" WHERE "submissionKey"=${input.submissionKey}::uuid`;
  if(replay){
    if(replay.rehearsalId!==record.id||replay.decision!==input.decision||replay.evidenceDigest!==input.evidenceDigest||replay.reason!==input.reason
      ||replay.actorIdentityId!==actor||replay.actorMembershipId!==member)throw new SubscriptionConflictError("Decision submission key already used");
    return {id:replay.id};
  }
  requireIndependentSimulation(actor,record.actorIdentityId);
  if(record.decision||record.evidenceDigest!==input.evidenceDigest)throw new SubscriptionConflictError("Simulation review changed; refresh");
  if(input.decision==="ACKNOWLEDGE_SIMULATION"){
    const current=await previewCorrection(tx,context,input,record.strategy);
    if(current.evidenceDigest!==record.evidenceDigest)throw new SubscriptionConflictError("Simulation evidence is stale; return for follow-up");
  }
  const [saved]=await tx.$queryRaw<{id:string}[]>`
    INSERT INTO "CommercialAccountingCorrectionRehearsalDecision" ("rehearsalId","submissionKey","evidenceDigest","decision","reason","actorIdentityId","actorMembershipId")
    VALUES (${record.id}::uuid,${input.submissionKey}::uuid,${input.evidenceDigest},${input.decision},${input.reason},${actor}::uuid,${member}::uuid)
    ON CONFLICT DO NOTHING RETURNING "id"`;
  if(!saved)throw new SubscriptionConflictError("Simulation decision changed; refresh");
  await writePlatformAudit(tx,context,"accounting.correction.rehearsal.decided","CommercialAccountingCorrectionRehearsal",record.id,input.reason,
    {decisionId:saved.id,decision:input.decision,connectionId:input.connectionId,customerAccountId:input.customerAccountId,comparisonId:input.comparisonId,
      ordinal:input.ordinal,evidenceDigest:input.evidenceDigest,executionEnabled:false});
  return saved;
}
export function rehearsalCsv(record:Rehearsal){
  const s=record.snapshot;
  return [["Sandbox correction simulation — not an executed correction"],["Simulation",record.id,"Strategy",s.strategy,"Decision",record.decision?.decision],
    ["Connection",s.connectionId,"Customer",s.customerAccountId,"Comparison",s.comparisonId,"Row",s.ordinal],["Approval",s.approvalId,"Case event",s.caseEventId],
    ["Evidence SHA-256",s.evidenceDigest,"Mapping SHA-256",s.mappingDigest,"Ledger SHA-256",s.invoice?.ledgerDigest],["Observed UTC",s.observedAt,"Recorded UTC",record.recordedAt],
    ["Invoice",s.invoice?.id,"Currency",s.invoice?.currency,"Current balance cents",s.beforeCents,"Hypothetical balance cents",s.afterCents,"Hypothetical delta cents",s.deltaCents],
    ["Execution enabled",false,"Ledger mutation",false,"Provider requests made",false],...s.blockers.map(b=>["CONTROL",b])];
}
