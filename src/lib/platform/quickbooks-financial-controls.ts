import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { PlatformAuthorizationContext } from "./authorization";
import { readLocalReconciliation,reconciliationTotals,type ReconciliationRow } from "./quickbooks-local-reconciliation";
import { caseRegister,evidenceHash,requireAccountingRead,type CaseRegister } from "./quickbooks-exception-cases";
import { readAccountingWorklist } from "./quickbooks-accounting-worklist";
import { latestRemediationRegister } from "./quickbooks-remediation";
import { SubscriptionValidationError } from "./subscriptions";
export const financialControlsRead=z.object({connectionId:z.string().uuid(),customerAccountId:z.string().uuid().optional(),
  view:z.enum(["all","open","pending","verified","returned","overdue","corrections","handoff"]).default("all"),page:z.coerce.number().int().min(1).max(200).default(1),format:z.literal("csv").optional()}).strict();
type Input=z.infer<typeof financialControlsRead>;
export function financialControlCurrencies(rows:ReconciliationRow[]){
  const issued=rows.filter(r=>r.status==="ISSUED");
  return reconciliationTotals(issued).map(t=>{
    const flagged=issued.filter(r=>r.currency===t.currency&&r.flags.length);
    return {...t,unmappedPaymentCents:(BigInt(t.paymentCents)-BigInt(t.mappedPaymentCents)).toString(),
      unmappedCreditCents:(BigInt(t.creditCents)-BigInt(t.mappedCreditCents)).toString(),
      flaggedInvoices:flagged.length,flaggedBalanceCents:flagged.reduce((n,r)=>n+BigInt(r.balanceCents),0n).toString()};
  });
}
const key=(r:{sourceKind:string;sourceId:string;ordinal:number})=>r.sourceKind+":"+r.sourceId+":"+r.ordinal;
type RemediationRegister=Awaited<ReturnType<typeof latestRemediationRegister>>;
export type RecordedSimulation={sourceId:string;ordinal:number;id:string;caseEventId:string;strategy:string;evidenceDigest:string;
  currency:string|null;beforeCents:string|null;afterCents:string|null;deltaCents:string|null;decision:string|null;recordedAt:Date;decisionAt:Date|null};
export function correctionRegisterState(c:CaseRegister["rows"][number],simulation:RecordedSimulation|null,remediation:RemediationRegister[number]|null){
  if(!simulation)return "NO_SIMULATION";
  if(simulation.caseEventId!==c.eventId||c.state!=="OPEN")return "HISTORICAL_CASE_REVISION";
  if(!simulation.decision)return "SIMULATION_REVIEW_PENDING";
  if(simulation.decision!=="ACKNOWLEDGE_SIMULATION")return "SIMULATION_RETURNED";
  if(remediation?.method==="CORRECTION_HANDOFF"&&remediation.caseEventId===c.eventId&&remediation.rehearsalId===simulation.id){
    if(remediation.decision==="VERIFY_LOCAL_EVIDENCE")return "HANDOFF_VERIFICATION_RECORDED";
    if(!remediation.decision)return "HANDOFF_REVIEW_PENDING";
    return "HANDOFF_RETURNED_OR_WITHDRAWN";
  }
  return "HANDOFF_REVIEW_NEEDED";
}
export function mergeFinancialCases(cases:CaseRegister["rows"],remediations:RemediationRegister,simulations:{sourceId:string;ordinal:number;pendingCount:number}[],latestSimulations:RecordedSimulation[]=[]){
  const byCase=new Map(remediations.map(r=>[key(r),r]));
  const pending=new Map(simulations.map(r=>[key({...r,sourceKind:"STATEMENT_EXCEPTION"}),r.pendingCount]));
  const latest=new Map(latestSimulations.map(r=>[key({...r,sourceKind:"STATEMENT_EXCEPTION"}),r]));
  return cases.map(c=>{
    const remediation=byCase.get(key(c))??null,latestSimulation=latest.get(key(c))??null;
    return {...c,remediation,pendingSimulations:pending.get(key(c))??0,latestSimulation,correctionState:correctionRegisterState(c,latestSimulation,remediation)};
  });
}
type ControlRow=ReturnType<typeof mergeFinancialCases>[number];
function matches(r:ControlRow,view:Input["view"]){
  if(view==="all")return true;
  if(view==="open")return r.state==="OPEN";
  if(view==="overdue")return r.overdue;
  if(view==="pending")return !!r.remediation&&!r.remediation.decision||r.pendingSimulations>0;
  if(view==="corrections")return r.latestSimulation!==null;
  if(view==="handoff")return ["HANDOFF_REVIEW_NEEDED","HANDOFF_REVIEW_PENDING","HANDOFF_RETURNED_OR_WITHDRAWN"].includes(r.correctionState);
  if(view==="verified")return r.remediation?.decision==="VERIFY_LOCAL_EVIDENCE";
  return r.remediation?.decision==="RETURN_FOR_FOLLOWUP"||r.remediation?.decision==="WITHDRAW";
}
export async function financialControls(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,input:Input){
  requireAccountingRead(context);
  const scope={connectionId:input.connectionId,customerAccountId:input.customerAccountId};
  const local=await readLocalReconciliation(tx,context,{...scope,view:"all",page:1,format:"csv"});
  const work=await readAccountingWorklist(tx,context,{...scope,kind:"all",view:"all",page:1,format:"csv"});
  const cases=await caseRegister(tx,context,{...scope,mode:"register",view:"all",page:1,format:"csv"});
  const remediations=await latestRemediationRegister(tx,context,scope);
  const pending=await tx.$queryRaw<{sourceId:string;ordinal:number;pendingCount:number}[]>(Prisma.sql`
    SELECT r."comparisonId" AS "sourceId",r."rowOrdinal" AS ordinal,count(*)::integer AS "pendingCount"
    FROM "CommercialAccountingCorrectionRehearsal" r JOIN "CommercialAccountingStatementComparison" s ON s."id"=r."comparisonId"
    LEFT JOIN "CommercialAccountingCorrectionRehearsalDecision" d ON d."rehearsalId"=r."id"
    WHERE s."connectionId"=${scope.connectionId}::uuid ${scope.customerAccountId?Prisma.sql`AND s."customerAccountId"=${scope.customerAccountId}::uuid`:Prisma.empty}
      AND d."id" IS NULL GROUP BY r."comparisonId",r."rowOrdinal" ORDER BY r."comparisonId",r."rowOrdinal" LIMIT 10001`);
  if(pending.length>10000)throw new SubscriptionValidationError("More than 10,000 pending simulations; narrow by customer");
  const latestSimulations=await tx.$queryRaw<RecordedSimulation[]>(Prisma.sql`
    SELECT DISTINCT ON (r."comparisonId",r."rowOrdinal") r."comparisonId" AS "sourceId",r."rowOrdinal" AS ordinal,r."id",r."caseEventId",r."strategy",r."evidenceDigest",
      CASE WHEN r."snapshot"->'invoice'->>'currency' ~ '^[A-Z]{3}$' THEN r."snapshot"->'invoice'->>'currency' END AS currency,
      CASE WHEN r."snapshot"->>'beforeCents' ~ '^-?[0-9]{1,19}$' THEN r."snapshot"->>'beforeCents' END AS "beforeCents",
      CASE WHEN r."snapshot"->>'afterCents' ~ '^-?[0-9]{1,19}$' THEN r."snapshot"->>'afterCents' END AS "afterCents",
      CASE WHEN r."snapshot"->>'deltaCents' ~ '^-?[0-9]{1,19}$' THEN r."snapshot"->>'deltaCents' END AS "deltaCents",d."decision",r."recordedAt",d."recordedAt" AS "decisionAt"
    FROM "CommercialAccountingCorrectionRehearsal" r JOIN "CommercialAccountingStatementComparison" s ON s."id"=r."comparisonId"
    LEFT JOIN "CommercialAccountingCorrectionRehearsalDecision" d ON d."rehearsalId"=r."id"
    WHERE s."connectionId"=${scope.connectionId}::uuid ${scope.customerAccountId?Prisma.sql`AND s."customerAccountId"=${scope.customerAccountId}::uuid`:Prisma.empty}
    ORDER BY r."comparisonId",r."rowOrdinal",r."recordedAt" DESC,r."id" DESC LIMIT 10001`);
  if(latestSimulations.length>10000)throw new SubscriptionValidationError("More than 10,000 correction observations; narrow by customer");
  const currency=financialControlCurrencies(local.rows),all=mergeFinancialCases(cases.rows,remediations,pending,latestSimulations),filtered=all.filter(r=>matches(r,input.view));
  const assigned=new Set(cases.rows.map(key));
  const unassigned=work.rows.filter(r=>!assigned.has(key({sourceKind:r.kind,sourceId:(r.comparisonId??r.jobId)!,ordinal:r.ordinal??0}))).length;
  const summary={scopedInvoices:local.candidateCount,issuedInvoices:local.rows.filter(r=>r.status==="ISSUED").length,
    flaggedInvoices:local.attentionCount,flaggedNonIssued:local.rows.filter(r=>r.status!=="ISSUED"&&r.flags.length).length,
    localReviewFollowup:local.rows.filter(r=>["FOLLOW_UP","OVERDUE","STALE"].includes(r.reviewState)).length,
    statementExceptionObservations:work.statementExceptions,activeCustomerExportExceptions:work.customerExportExceptions,
    unassignedExceptionObservations:unassigned,assignedCases:cases.total,openCases:cases.open,overdueCases:cases.overdue,ownerReassignment:cases.reassignmentRequired,
    pendingSimulations:pending.reduce((n,r)=>n+r.pendingCount,0),pendingRemediations:remediations.filter(r=>!r.decision).length,
    assignedCasesWithSimulations:all.filter(r=>r.latestSimulation).length,
    recordedAcknowledgedSimulations:all.filter(r=>r.latestSimulation?.decision==="ACKNOWLEDGE_SIMULATION").length,
    correctionHandoffFollowup:all.filter(r=>matches(r,"handoff")).length,
    recordedVerifiedRemediations:remediations.filter(r=>r.decision==="VERIFY_LOCAL_EVIDENCE").length,
    returnedOrWithdrawnRemediations:remediations.filter(r=>r.decision==="RETURN_FOR_FOLLOWUP"||r.decision==="WITHDRAW").length};
  const basis=[scope,summary,currency,local.rows.map(r=>[r.id,r.snapshotHash,r.latestReview?.id,r.reviewState]),work.rows.map(r=>[r.comparisonId,r.ordinal,r.jobId,r.reviewId,r.state,r.overdue]),
    cases.rows.map(r=>[r.eventId,r.state,r.ownerEligible,r.overdue]),remediations,pending,latestSimulations];
  return {connectionId:input.connectionId,customerAccountId:input.customerAccountId??null,asOf:local.asOf,summary,currency,evidenceDigest:evidenceHash(basis),
    total:filtered.length,page:input.page,pageSize:50,view:input.view,rows:input.format?filtered:filtered.slice((input.page-1)*50,input.page*50),
    providerVerified:false as const,ledgerMutation:false as const,executionEnabled:false as const};
}
export type FinancialControls=Awaited<ReturnType<typeof financialControls>>;
export function financialControlsCsv(r:FinancialControls){
  return [["Sandbox financial controls — local evidence only"],["Observed UTC",r.asOf,"Connection",r.connectionId,"Customer",r.customerAccountId,"Case view",r.view,"Evidence SHA-256",r.evidenceDigest],
    ["Provider verified",false,"Ledger mutation",false,"Execution enabled",false],["Metric","Count"],...Object.entries(r.summary),
    ["Currency","Issued scoped invoices","Issued cents","Outstanding cents","Local net payment cents","Mapped payment cents","Unmapped payment cents",
      "Local net credit cents","Mapped credit cents","Unmapped credit cents","Flagged issued invoices","Flagged invoice balance cents"],
    ...r.currency.map(c=>[c.currency,c.invoices,c.invoiceCents,c.balanceCents,c.paymentCents,c.mappedPaymentCents,c.unmappedPaymentCents,c.creditCents,c.mappedCreditCents,
      c.unmappedCreditCents,c.flaggedInvoices,c.flaggedBalanceCents]),
    ["Customer","Customer code","Source kind","Source id","Ordinal","Case event","Tracking state","Owner identity","Owner eligible","Priority","Due UTC","Overdue",
      "Pending simulations","Latest remediation packet","Recorded remediation decision","Decision UTC","Correction tracking","Latest simulation","Simulation strategy","Simulation decision","Simulation evidence SHA-256","Simulation currency","Recorded before cents","Hypothetical after cents","Hypothetical delta cents"],
    ...r.rows.map(c=>[c.customerAccountId,c.customerCode,c.sourceKind,c.sourceId,c.ordinal,c.eventId,c.state,c.ownerIdentityId,c.ownerEligible,c.priority,c.dueAt,c.overdue,
      c.pendingSimulations,c.remediation?.id,c.remediation?.decision??(c.remediation?"PENDING":null),c.remediation?.decisionAt,c.correctionState,c.latestSimulation?.id,c.latestSimulation?.strategy,c.latestSimulation?.decision,c.latestSimulation?.evidenceDigest,
      c.latestSimulation?.currency,c.latestSimulation?.beforeCents,c.latestSimulation?.afterCents,c.latestSimulation?.deltaCents])];
}
