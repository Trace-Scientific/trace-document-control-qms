// Server-only composition. No provider client, credential, checkout URL, or
// observation runner is supplied here. A missing/invalid policy denies access.
import type { NextRequest } from "next/server";
import { db } from "../db";
import { ClientBillingAccessDenied, withRequiredClientBillingGrants } from "./client-authorization";
import { stripeFinancialWebhookPolicy } from "./stripe-sandbox-financial-webhook";
import { createPostgresStripeFinancialReviewStore } from "./stripe-sandbox-financial-review-postgres";
import { createPostgresStripeSandboxAcceptanceStore } from "./stripe-sandbox-acceptance-postgres";
import type { WorkbenchCommand, WorkbenchQuery } from "./stripe-sandbox-workbench-input";

export function workbenchPolicy(raw=process.env.QMS_STRIPE_SANDBOX_WORKBENCH_POLICY){
  if(!raw||raw.length>4096)return null;
  try{return stripeFinancialWebhookPolicy(JSON.parse(raw));}catch{return null;}
}
async function scopeFor(request:NextRequest){
  const policy=workbenchPolicy();
  if(!policy)throw new ClientBillingAccessDenied();
  const scope=await withRequiredClientBillingGrants(request,["billing.read","billing.payment.manage"],async (_tx,actor)=>({
    customerAccountId:actor.customerAccountId,userId:actor.userId,
  }));
  return {policy,scope};
}
export async function getSandboxWorkbenchAccess(request:NextRequest){
  const {policy,scope}=await scopeFor(request);
  return createPostgresStripeFinancialReviewStore(db,policy,scope).workbenchAccess();
}
export async function readSandboxWorkbench(request:NextRequest,query:WorkbenchQuery){
  const {policy,scope}=await scopeFor(request);
  const store=createPostgresStripeFinancialReviewStore(db,policy,scope);
  switch(query.view){
    case "settlement":return store.settlementPreview(query.requestId);
    case "settlementHistory":return store.settlementHistory(query.requestId,query.offset);
    case "list":return store.workbenchPage(query.offset);
    case "detail":return store.workbenchDetail(query.requestId);
    case "history":return store.workbenchHistory(query.requestId,query.history,query.offset);
  }
}
export async function mutateSandboxWorkbench(request:NextRequest,command:WorkbenchCommand){
  const {policy,scope}=await scopeFor(request);
  const review=createPostgresStripeFinancialReviewStore(db,policy,scope);
  const approval=createPostgresStripeSandboxAcceptanceStore(db,policy,scope);
  switch(command.action){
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
export type WorkbenchDetailData=NonNullable<Awaited<ReturnType<Store["workbenchDetail"]>>>;
export type WorkbenchHistoryData=NonNullable<Awaited<ReturnType<Store["workbenchHistory"]>>>;
export type WorkbenchSettlementData=NonNullable<Awaited<ReturnType<Store["settlementPreview"]>>>;
export type WorkbenchSettlementHistoryData=NonNullable<Awaited<ReturnType<Store["settlementHistory"]>>>;
