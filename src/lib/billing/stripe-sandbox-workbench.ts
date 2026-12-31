// Server-only composition. No provider client, credential, checkout URL, or
// observation runner is supplied here. A missing/invalid policy denies access.
import type { NextRequest } from "next/server";
import { db } from "../db";
import { ClientBillingAccessDenied, withRequiredClientBillingGrants } from "./client-authorization";
import { stripeFinancialWebhookPolicy } from "./stripe-sandbox-financial-webhook";
import { createPostgresStripeFinancialReviewStore } from "./stripe-sandbox-financial-review-postgres";
import { createPostgresStripeSandboxAcceptanceStore } from "./stripe-sandbox-acceptance-postgres";
import { createPostgresStripeRecoveryDispositionStore } from "./stripe-sandbox-recovery-disposition-postgres";
import {createPostgresStripeSandboxRetryStore} from "./stripe-sandbox-retry-postgres";
import type { WorkbenchCommand, WorkbenchQuery } from "./stripe-sandbox-workbench-input";

export function workbenchPolicy(raw=process.env.QMS_STRIPE_SANDBOX_WORKBENCH_POLICY){
  if(!raw||raw.length>4096)return null;
  try{return stripeFinancialWebhookPolicy(JSON.parse(raw));}catch{return null;}
}
export async function sandboxWorkbenchScope(request:NextRequest){
  const policy=workbenchPolicy();
  if(!policy)throw new ClientBillingAccessDenied();
  const scope=await withRequiredClientBillingGrants(request,["billing.read","billing.payment.manage"],async (_tx,actor)=>({
    customerAccountId:actor.customerAccountId,userId:actor.userId,
  }));
  return {policy,scope};
}
export async function getSandboxWorkbenchAccess(request:NextRequest){
  const {policy,scope}=await sandboxWorkbenchScope(request);
  return createPostgresStripeFinancialReviewStore(db,policy,scope).workbenchAccess();
}
export async function readSandboxWorkbench(request:NextRequest,query:WorkbenchQuery){
  const {policy,scope}=await sandboxWorkbenchScope(request);
  const store=createPostgresStripeFinancialReviewStore(db,policy,scope);
  switch(query.view){
    case "commercialHandoff":return store.commercialHandoffPreview(query.requestId);
    case "reconciliation":return store.reconciliationPreview(query.requestId);
    case "reconciliationHistory":return store.reconciliationHistory(query.requestId,query.offset);
    case "ledger":return store.ledgerPreview(query.requestId);
    case "ledgerHistory":return store.ledgerHistory(query.requestId,query.offset);
    case "ledgerReceipt":return store.ledgerReceipt(query.requestId,query.receiptId);
    case "retryHistory":return createPostgresStripeSandboxRetryStore(db,policy,scope).history(query.requestId,query.offset);
    case "retry":return createPostgresStripeSandboxRetryStore(db,policy,scope).preview(query.requestId);
    case "recovery":return createPostgresStripeRecoveryDispositionStore(db,policy,scope).preview(query.requestId);
    case "recoveryHistory":return createPostgresStripeRecoveryDispositionStore(db,policy,scope).history(query.requestId,query.offset);
    case "settlement":return store.settlementPreview(query.requestId);
    case "settlementHistory":return store.settlementHistory(query.requestId,query.offset);
    case "list":return store.workbenchPage(query.offset);
    case "operations":return store.workbenchPage(query.offset,query.invoiceId,true);
    case "operationsExport":return store.workbenchPage(query.offset,query.invoiceId,true,true);
    case "detail":return store.workbenchDetail(query.requestId);
    case "reviewers":return store.workbenchReviewers(query.requestId,query.role,query.search,query.offset);
    case "history":return store.workbenchHistory(query.requestId,query.history,query.offset);
  }
}
export async function mutateSandboxWorkbench(request:NextRequest,command:WorkbenchCommand){
  const {policy,scope}=await sandboxWorkbenchScope(request);
  const review=createPostgresStripeFinancialReviewStore(db,policy,scope);
  const approval=createPostgresStripeSandboxAcceptanceStore(db,policy,scope);
  switch(command.action){
    case "authorizeRetry":return (await createPostgresStripeSandboxRetryStore(db,policy,scope).authorize(command.requestId,command.dispositionId,command.revision)).kind;
    case "closeReconciliation":return (await review.closeReconciliation(command.requestId,command.postingId,command.revision)).kind;
    case "postLedger":return (await review.postLedger(command.requestId,command.confirmationId,command.revision)).kind;
    case "recordRecoveryDisposition":return (await createPostgresStripeRecoveryDispositionStore(db,policy,scope).record(command.requestId,command.lookupId,command.revision)).kind;
    case "proposeSettlement":return (await review.proposeSettlement(command.requestId,command.revision)).kind;
    case "confirmSettlement":return (await review.confirmSettlement(command.requestId,command.proposalId,command.revision)).kind;
    case "issue":{
      const result=await approval.issue(command.requestId,command.collectorId,command.attestation,command.minutes,command.issuanceId);
      // Do not return the approval manifest (or expose provider/account data).
      return result.kind;
    }
    case "revoke":return approval.revoke(command.requestId,command.approvalId,command.reason);
    case "review":return review.review(command.requestId,command.revision,command.decision,command.reason);
    case "assign":return (await review.assignException(command.requestId,command.revision,command.previousId,command.assigneeId,command.dueAt)).kind;
    case "followUp":return (await review.followUpException(command.requestId,command.revision,command.previousId,command.reason)).kind;
  }
}

type Store=ReturnType<typeof createPostgresStripeFinancialReviewStore>;
export type WorkbenchPageData=NonNullable<Awaited<ReturnType<Store["workbenchPage"]>>>;
export type WorkbenchReviewerData=NonNullable<Awaited<ReturnType<Store["workbenchReviewers"]>>>;
export type WorkbenchDetailData=NonNullable<Awaited<ReturnType<Store["workbenchDetail"]>>>;
export type WorkbenchHistoryData=NonNullable<Awaited<ReturnType<Store["workbenchHistory"]>>>;
export type WorkbenchSettlementData=NonNullable<Awaited<ReturnType<Store["settlementPreview"]>>>;
export type WorkbenchSettlementHistoryData=NonNullable<Awaited<ReturnType<Store["settlementHistory"]>>>;

export type WorkbenchLedgerData=NonNullable<Awaited<ReturnType<Store["ledgerPreview"]>>>;
export type WorkbenchLedgerHistoryData=NonNullable<Awaited<ReturnType<Store["ledgerHistory"]>>>;
type RecoveryStore=ReturnType<typeof createPostgresStripeRecoveryDispositionStore>;
export type WorkbenchRecoveryData=NonNullable<Awaited<ReturnType<RecoveryStore["preview"]>>>;
export type WorkbenchRecoveryHistoryData=NonNullable<Awaited<ReturnType<RecoveryStore["history"]>>>;

export type WorkbenchRetryData=NonNullable<Awaited<ReturnType<ReturnType<typeof createPostgresStripeSandboxRetryStore>["preview"]>>>;
export type WorkbenchRetryHistoryData=NonNullable<Awaited<ReturnType<ReturnType<typeof createPostgresStripeSandboxRetryStore>["history"]>>>;

export type WorkbenchReconciliationData=NonNullable<Awaited<ReturnType<Store["reconciliationPreview"]>>>;
export type WorkbenchReconciliationHistoryData=NonNullable<Awaited<ReturnType<Store["reconciliationHistory"]>>>;

export type WorkbenchCommercialHandoffData=NonNullable<Awaited<ReturnType<Store["commercialHandoffPreview"]>>>;
