import { z } from "zod";
import { db } from "../db";
import { requirePlatformAuthorization,type PlatformAuthorizationContext } from "./authorization";
import { verifyInvoiceRecoveryCandidate } from "./quickbooks-invoice-recovery-verification";
import { inspectQuickBooksExportOutcome } from "./quickbooks-outcome-inspection";
export const recoveryEligibilityInput=z.object({connectionId:z.string().uuid(),jobId:z.string().uuid(),reviewId:z.string().uuid()}).strict();
export async function inspectInvoiceRecoveryEligibility(context:PlatformAuthorizationContext,input:z.infer<typeof recoveryEligibilityInput>){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 const v=recoveryEligibilityInput.parse(input);
 const rows=await db.$queryRaw<Array<{externalInvoiceId:string;externalVersion:string}>>`
 SELECT r."externalInvoiceId",r."externalVersion" FROM "CommercialAccountingInvoiceRecoveryReview" r
 JOIN "CommercialAccountingSyncJob" j ON j."id"=r."jobId" AND j."connectionId"=r."connectionId"
 JOIN "CommercialAccountingConnection" a ON a."id"=j."connectionId"
 WHERE r."id"=${v.reviewId}::uuid AND r."jobId"=${v.jobId}::uuid AND r."connectionId"=${v.connectionId}::uuid
 AND r."decision"='MATCH_RECORDED_NO_ADOPTION' AND j."status"='REVIEW_REQUIRED' AND j."operation"='INVOICE_EXPORT'
 AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
 `;
 const review=rows[0];if(!review)throw new Error("Recovery review unavailable");
 const outcome=await inspectQuickBooksExportOutcome(context,{connectionId:v.connectionId,jobId:v.jobId});
 const evidence=await verifyInvoiceRecoveryCandidate(context,{connectionId:v.connectionId,jobId:v.jobId,externalInvoiceId:review.externalInvoiceId});
 const blockers=[...evidence.blockers];
 if(evidence.externalVersion!==review.externalVersion)blockers.push("REVIEW_VERSION_CHANGED");
 if(outcome.truncated||outcome.candidates.length!==1||outcome.candidates[0]?.id!==review.externalInvoiceId)blockers.push("UNIQUE_CANDIDATE_NOT_ESTABLISHED");
 if(outcome.mappedId!==null)blockers.push("EXISTING_MAPPING_REVIEW_REQUIRED");
 return {id:v.jobId,reviewId:v.reviewId,externalInvoiceId:review.externalInvoiceId,externalVersion:evidence.externalVersion,verifiedAt:evidence.verifiedAt,matchingEvidence:blockers.length===0,blockers:[...new Set([...blockers,"PROVIDER_RECOVERY_ACCEPTANCE_REQUIRED","ADOPTION_AUTHORIZATION_REQUIRED"])],adoptionEnabled:false,retryEnabled:false,retryBlockers:["PRIOR_EXPORT_OUTCOME_UNCERTAIN","NO_SAFE_RETRY_PROOF"]};
}
