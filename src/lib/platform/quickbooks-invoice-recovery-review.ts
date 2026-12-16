import { z } from "zod";
import { db } from "../db";
import { requirePlatformAuthorization,type PlatformAuthorizationContext } from "./authorization";
import { SubscriptionConflictError } from "./subscriptions";
import { invoiceRecoveryVerificationInput,lockInvoiceRecoverySource,verifyInvoiceRecoveryCandidate } from "./quickbooks-invoice-recovery-verification";
export const invoiceRecoveryReviewInput=invoiceRecoveryVerificationInput.extend({expectedVersion:z.string().regex(/^[0-9]{1,100}$/),reason:z.string().trim().min(1).max(1000),confirmed:z.literal(true)});
export async function recordInvoiceRecoveryReview(context:PlatformAuthorizationContext,input:z.infer<typeof invoiceRecoveryReviewInput>){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true")throw new Error("Sandbox review disabled");
 const v=invoiceRecoveryReviewInput.parse(input);
 const evidence=await verifyInvoiceRecoveryCandidate(context,{connectionId:v.connectionId,jobId:v.jobId,externalInvoiceId:v.externalInvoiceId});
 if(!evidence.fieldsMatch||evidence.externalVersion!==v.expectedVersion)throw new SubscriptionConflictError("Invoice evidence changed or requires review");
 return db.$transaction(async tx=>{
 const source = await lockInvoiceRecoverySource(tx, v);
 if (!source?.localEligible || source.mappingConflict) {
   throw new SubscriptionConflictError("Local invoice changed during verification. Inspect the candidate again.");
 }
 const rows=await tx.$queryRaw<Array<{id:string}>>`
 INSERT INTO "CommercialAccountingInvoiceRecoveryReview" ("jobId","connectionId","externalInvoiceId","externalVersion","reviewedByIdentityId","reviewedByMembershipId","reviewReason","verifiedAt","decision")
 VALUES (${v.jobId}::uuid,${v.connectionId}::uuid,${v.externalInvoiceId},${evidence.externalVersion},${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,${v.reason},${evidence.verifiedAt}::timestamptz,'MATCH_RECORDED_NO_ADOPTION') RETURNING "id"
 `;
 const id=rows[0].id;
 await tx.$executeRaw`
 INSERT INTO "PlatformAuditEvent" ("id","actorIdentityId","actorMembershipId","action","entityType","entityId","reason","metadata")
 VALUES (gen_random_uuid(),${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,'accounting.invoice.recovery.reviewed','CommercialAccountingSyncJob',${v.jobId}::uuid,${v.reason},${JSON.stringify({reviewId:id,connectionId:v.connectionId,externalInvoiceId:v.externalInvoiceId,externalVersion:evidence.externalVersion,verifiedAt:evidence.verifiedAt,decision:"MATCH_RECORDED_NO_ADOPTION"})}::jsonb)
 `;
 return {id,status:"REVIEW_REQUIRED",decision:"MATCH_RECORDED_NO_ADOPTION",adoptionEnabled:false,retryEnabled:false};
 });
}
