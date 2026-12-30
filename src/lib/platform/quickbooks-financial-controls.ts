import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { PlatformAuthorizationContext } from "./authorization";
import { readLocalReconciliation,reconciliationTotals,type ReconciliationRow } from "./quickbooks-local-reconciliation";
import { caseRegister,evidenceHash,requireAccountingRead,type CaseRegister } from "./quickbooks-exception-cases";
import { readAccountingWorklist } from "./quickbooks-accounting-worklist";
import { latestRemediationRegister } from "./quickbooks-remediation";
import { SubscriptionValidationError } from "./subscriptions";
export const financialControlsRead=z.object({connectionId:z.string().uuid(),customerAccountId:z.string().uuid().optional(),ownerMembershipId:z.string().uuid().optional(),
  view:z.enum(["all","open","mine","acknowledged","escalated","pending","verified","returned","overdue","corrections","handoff","recovery","escalation"]).default("all"),page:z.coerce.number().int().min(1).max(200).default(1),format:z.literal("csv").optional()}).strict();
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
export type AccountingCaseIntent="REASSIGN"|"ESCALATE"|"FOLLOW_UP";
type TriageFlag="OWNER_REASSIGNMENT_REQUIRED"|"CASE_OVERDUE"|"HIGH_PRIORITY"|"HISTORICAL_SIMULATION"|"SIMULATION_REVIEW_PENDING"|"SIMULATION_RETURNED"|
  "HANDOFF_REVIEW_NEEDED"|"HANDOFF_REVIEW_PENDING"|"REMEDIATION_RETURNED"|"HISTORICAL_REMEDIATION"|"REMEDIATION_REVIEW_PENDING";
export function caseTriage(c:CaseRegister["rows"][number],simulation:RecordedSimulation|null,remediation:RemediationRegister[number]|null,pendingSimulations:number){
  const flags:TriageFlag[]=[];
  if(c.state!=="OPEN")return {flags,rank:9,intent:null as AccountingCaseIntent|null,recommendation:null as string|null,escalation:false,recovery:false};
  if(!c.ownerEligible)flags.push("OWNER_REASSIGNMENT_REQUIRED");
  if(c.overdue)flags.push("CASE_OVERDUE");
  if(["HIGH","URGENT"].includes(c.priority))flags.push("HIGH_PRIORITY");
  const correction=correctionRegisterState(c,simulation,remediation);
  if(correction==="HISTORICAL_CASE_REVISION")flags.push("HISTORICAL_SIMULATION");
  if(pendingSimulations>0||correction==="SIMULATION_REVIEW_PENDING")flags.push("SIMULATION_REVIEW_PENDING");
  if(correction==="SIMULATION_RETURNED")flags.push("SIMULATION_RETURNED");
  if(correction==="HANDOFF_REVIEW_NEEDED")flags.push("HANDOFF_REVIEW_NEEDED");
  if(correction==="HANDOFF_REVIEW_PENDING")flags.push("HANDOFF_REVIEW_PENDING");
  if(remediation&&remediation.caseEventId!==c.eventId)flags.push("HISTORICAL_REMEDIATION");
  if(remediation&&remediation.decision===null)flags.push("REMEDIATION_REVIEW_PENDING");
  if(remediation&&["RETURN_FOR_FOLLOWUP","WITHDRAW"].includes(remediation.decision??""))flags.push("REMEDIATION_RETURNED");
  const escalation=!c.ownerEligible||c.overdue||["HIGH","URGENT"].includes(c.priority);
  const recovery=flags.some(f=>!["OWNER_REASSIGNMENT_REQUIRED","CASE_OVERDUE","HIGH_PRIORITY"].includes(f));
  if(!c.ownerEligible)return {flags,rank:0,intent:"REASSIGN" as const,recommendation:"Select an active authorized owner before further case work.",escalation,recovery};
  if(c.overdue)return {flags,rank:1,intent:"ESCALATE" as const,recommendation:"Renew the overdue deadline and review priority; record the follow-up reason.",escalation,recovery};
  if(flags.includes("SIMULATION_REVIEW_PENDING"))return {flags,rank:c.priority==="URGENT"?2:3,intent:null,recommendation:"Independently review or return pending simulations before acknowledgment.",escalation,recovery};
  if(flags.includes("REMEDIATION_REVIEW_PENDING"))return {flags,rank:c.priority==="URGENT"?2:3,intent:null,recommendation:"Independently review or withdraw the pending remediation packet.",escalation,recovery};
  if(recovery)return {flags,rank:c.priority==="URGENT"?2:4,intent:null,recommendation:"Recheck current source evidence and prepare a current remediation or simulation; recorded history is not authorization.",escalation,recovery};
  return {flags,rank:c.priority==="URGENT"?2:5,intent:null,recommendation:escalation?"Review the escalated case and confirm its owner and follow-up deadline.":null,escalation,recovery};
}
export function mergeFinancialCases(cases:CaseRegister["rows"],remediations:RemediationRegister,simulations:{sourceId:string;ordinal:number;pendingCount:number}[],latestSimulations:RecordedSimulation[]=[]){
  const byCase=new Map(remediations.map(r=>[key(r),r]));
  const pending=new Map(simulations.map(r=>[key({...r,sourceKind:"STATEMENT_EXCEPTION"}),r.pendingCount]));
  const latest=new Map(latestSimulations.map(r=>[key({...r,sourceKind:"STATEMENT_EXCEPTION"}),r]));
  return cases.map(c=>{
    const remediation=byCase.get(key(c))??null,latestSimulation=latest.get(key(c))??null;
    const pendingSimulations=pending.get(key(c))??0;
    return {...c,remediation,pendingSimulations,latestSimulation,correctionState:correctionRegisterState(c,latestSimulation,remediation),
      triage:caseTriage(c,latestSimulation,remediation,pendingSimulations)};
  });
}
type ControlRow=ReturnType<typeof mergeFinancialCases>[number];
// Counts cases, not financial amounts or individual simulation packets. Owners
// with the same display name remain distinct by their exact membership.
export function accountingOwnerWorkload(rows:ControlRow[]){
  type Workload={ownerIdentityId:string;ownerMembershipId:string;ownerName:string;open:number;overdue:number;urgent:number;
    recovery:number;pendingReviewCases:number;reassignmentRequired:number;nextDueAt:Date|null};
  const groups=new Map<string,Workload>();
  for(const row of rows){
    if(row.state!=="OPEN")continue;
    const key=row.ownerIdentityId+":"+row.ownerMembershipId;
    let group=groups.get(key);
    if(!group){group={ownerIdentityId:row.ownerIdentityId,ownerMembershipId:row.ownerMembershipId,ownerName:row.ownerName,
      open:0,overdue:0,urgent:0,recovery:0,pendingReviewCases:0,reassignmentRequired:0,nextDueAt:null};groups.set(key,group);}
    group.open++;
    if(row.overdue)group.overdue++;
    if(row.priority==="URGENT")group.urgent++;
    if(row.triage.recovery)group.recovery++;
    if(row.pendingSimulations>0||row.remediation&&!row.remediation.decision)group.pendingReviewCases++;
    if(!row.ownerEligible)group.reassignmentRequired++;
    if(row.dueAt&&(!group.nextDueAt||row.dueAt<group.nextDueAt))group.nextDueAt=row.dueAt;
  }
  return [...groups.values()].sort((a,b)=>b.reassignmentRequired-a.reassignmentRequired||b.overdue-a.overdue||b.urgent-a.urgent||
    (a.nextDueAt?.getTime()??Number.MAX_SAFE_INTEGER)-(b.nextDueAt?.getTime()??Number.MAX_SAFE_INTEGER)||
    a.ownerName.localeCompare(b.ownerName)||a.ownerMembershipId.localeCompare(b.ownerMembershipId));
}
export function matchesFinancialCase(r:ControlRow,view:Input["view"],actor?:{identityId:string;membershipId:string}){
  if(view==="all")return true;
  if(view==="open")return r.state==="OPEN";
  if(view==="mine")return !!actor&&r.state==="OPEN"&&r.ownerIdentityId===actor.identityId&&r.ownerMembershipId===actor.membershipId;
  if(view==="acknowledged")return r.state==="ACKNOWLEDGED";
  if(view==="escalated")return r.state==="OPEN"&&["HIGH","URGENT"].includes(r.priority);
  if(view==="overdue")return r.overdue;
  if(view==="pending")return !!r.remediation&&!r.remediation.decision||r.pendingSimulations>0;
  if(view==="corrections")return r.latestSimulation!==null;
  if(view==="handoff")return ["HANDOFF_REVIEW_NEEDED","HANDOFF_REVIEW_PENDING","HANDOFF_RETURNED_OR_WITHDRAWN"].includes(r.correctionState);
  if(view==="recovery")return r.triage.recovery;
  if(view==="escalation")return r.triage.escalation;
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
  const currency=financialControlCurrencies(local.rows),all=mergeFinancialCases(cases.rows,remediations,pending,latestSimulations),filtered=all.filter(r=>(!input.ownerMembershipId||r.ownerMembershipId===input.ownerMembershipId)&&matchesFinancialCase(r,input.view,{identityId:context.platformIdentityId,membershipId:context.platformMembershipId}));
  const ownerWorkload=accountingOwnerWorkload(all);
  if(input.view==="recovery"||input.view==="escalation")filtered.sort((a,b)=>a.triage.rank-b.triage.rank||
    (a.dueAt?.getTime()??Number.MAX_SAFE_INTEGER)-(b.dueAt?.getTime()??Number.MAX_SAFE_INTEGER)||a.eventId.localeCompare(b.eventId));
  const summary={scopedInvoices:local.candidateCount,issuedInvoices:local.rows.filter(r=>r.status==="ISSUED").length,
    flaggedInvoices:local.attentionCount,flaggedNonIssued:local.rows.filter(r=>r.status!=="ISSUED"&&r.flags.length).length,
    localReviewFollowup:local.rows.filter(r=>["FOLLOW_UP","OVERDUE","STALE"].includes(r.reviewState)).length,
    statementExceptionObservations:work.statementExceptions,activeCustomerExportExceptions:work.customerExportExceptions,activeInvoiceExportExceptions:work.invoiceExportExceptions,
    unassignedExceptionObservations:work.unassigned,assignedCases:cases.total,openCases:cases.open,myOpenCases:all.filter(r=>matchesFinancialCase(r,"mine",{identityId:context.platformIdentityId,membershipId:context.platformMembershipId})).length,overdueCases:cases.overdue,ownerReassignment:cases.reassignmentRequired,
    pendingSimulations:pending.reduce((n,r)=>n+r.pendingCount,0),pendingRemediations:remediations.filter(r=>!r.decision).length,
    escalationCases:all.filter(r=>r.triage.escalation).length,recoveryCases:all.filter(r=>r.triage.recovery).length,
    overdueReviewCases:all.filter(r=>r.overdue&&(r.pendingSimulations>0||r.remediation&&!r.remediation.decision)).length,
    urgentCases:all.filter(r=>r.state==="OPEN"&&r.priority==="URGENT").length,
    assignedCasesWithSimulations:all.filter(r=>r.latestSimulation).length,
    recordedAcknowledgedSimulations:all.filter(r=>r.latestSimulation?.decision==="ACKNOWLEDGE_SIMULATION").length,
    correctionHandoffFollowup:all.filter(r=>matchesFinancialCase(r,"handoff")).length,
    recordedVerifiedRemediations:remediations.filter(r=>r.decision==="VERIFY_LOCAL_EVIDENCE").length,
    returnedOrWithdrawnRemediations:remediations.filter(r=>r.decision==="RETURN_FOR_FOLLOWUP"||r.decision==="WITHDRAW").length};
  const basis=[scope,input.view,input.view==="mine"?[context.platformIdentityId,context.platformMembershipId]:null,input.ownerMembershipId??null,summary,currency,ownerWorkload,local.rows.map(r=>[r.id,r.snapshotHash,r.latestReview?.id,r.reviewState]),work.rows.map(r=>[r.comparisonId,r.ordinal,r.jobId,r.reviewId,r.state,r.overdue]),
    cases.rows.map(r=>[r.eventId,r.state,r.ownerEligible,r.overdue]),remediations,pending,latestSimulations,all.map(r=>[r.eventId,r.triage])];
  return {connectionId:input.connectionId,customerAccountId:input.customerAccountId??null,asOf:local.asOf,summary,currency,ownerMembershipId:input.ownerMembershipId??null,ownerWorkload,evidenceDigest:evidenceHash(basis),
    total:filtered.length,page:input.page,pageSize:50,view:input.view,rows:input.format?filtered:filtered.slice((input.page-1)*50,input.page*50),
    providerVerified:false as const,ledgerMutation:false as const,executionEnabled:false as const};
}
export type FinancialControls=Awaited<ReturnType<typeof financialControls>>;
export function financialControlsCsv(r:FinancialControls){
  return [["Sandbox financial controls — local evidence only"],["Observed UTC",r.asOf,"Connection",r.connectionId,"Customer",r.customerAccountId,"Case view",r.view,"Case owner membership",r.ownerMembershipId,"Evidence SHA-256",r.evidenceDigest],
    ["Provider verified",false,"Ledger mutation",false,"Execution enabled",false],["Summary, currency and owner workload cover the full customer/connection scope; the case filters affect only case rows."],["Metric","Count"],...Object.entries(r.summary),
    ["Currency","Issued scoped invoices","Issued cents","Outstanding cents","Local net payment cents","Mapped payment cents","Unmapped payment cents",
      "Local net credit cents","Mapped credit cents","Unmapped credit cents","Flagged issued invoices","Flagged invoice balance cents"],
    ...r.currency.map(c=>[c.currency,c.invoices,c.invoiceCents,c.balanceCents,c.paymentCents,c.mappedPaymentCents,c.unmappedPaymentCents,c.creditCents,c.mappedCreditCents,
      c.unmappedCreditCents,c.flaggedInvoices,c.flaggedBalanceCents]),
    ["Open case workload by owner (full scope)"],
    ["Owner name","Owner identity","Owner membership","Open cases","Overdue","Urgent","Recovery","Cases with pending reviews","Reassignment required","Earliest due UTC"],
    ...r.ownerWorkload.map(o=>[o.ownerName,o.ownerIdentityId,o.ownerMembershipId,o.open,o.overdue,o.urgent,o.recovery,o.pendingReviewCases,o.reassignmentRequired,o.nextDueAt]),
    ["Customer","Customer code","Source kind","Source id","Ordinal","Case event","Sequence","Case recorded UTC","Tracking state","Owner identity","Owner membership","Owner eligible","Priority","Due UTC","Overdue",
      "Pending simulations","Latest remediation packet","Recorded remediation decision","Decision UTC","Correction tracking","Latest simulation","Simulation strategy","Simulation decision","Simulation evidence SHA-256","Simulation currency","Recorded before cents","Hypothetical after cents","Hypothetical delta cents","Recovery / escalation flags","Suggested next action","Escalation required","Recovery follow-up required"],
    ...r.rows.map(c=>[c.customerAccountId,c.customerCode,c.sourceKind,c.sourceId,c.ordinal,c.eventId,c.sequence,c.recordedAt,c.state,c.ownerIdentityId,c.ownerMembershipId,c.ownerEligible,c.priority,c.dueAt,c.overdue,
      c.pendingSimulations,c.remediation?.id,c.remediation?.decision??(c.remediation?"PENDING":null),c.remediation?.decisionAt,c.correctionState,c.latestSimulation?.id,c.latestSimulation?.strategy,c.latestSimulation?.decision,c.latestSimulation?.evidenceDigest,
      c.latestSimulation?.currency,c.latestSimulation?.beforeCents,c.latestSimulation?.afterCents,c.latestSimulation?.deltaCents,c.triage.flags.join("; "),c.triage.recommendation,c.triage.escalation,c.triage.recovery])];
}
