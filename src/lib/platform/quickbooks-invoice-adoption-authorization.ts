import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "../db";
import { SubscriptionConflictError } from "./subscriptions";
import { requirePlatformAuthorization,type PlatformAuthorizationContext } from "./authorization";
import { recoveryEligibilityInput,inspectInvoiceRecoveryEligibility } from "./quickbooks-invoice-recovery-eligibility";
import { lockLocalAdoptionSnapshot } from "./quickbooks-invoice-adoption-preflight";
async function requireAvailableIntentSlot(
 reader: Pick<Prisma.TransactionClient, "$queryRaw">,
 scope: z.infer<typeof recoveryEligibilityInput>,
) {
 const [slot] = await reader.$queryRaw<{ occupied: boolean }[]>`
   SELECT slots."outstandingCount">0 AS occupied
   FROM "CommercialAccountingInvoiceAdoptionIntentCount" slots
   JOIN "CommercialAccountingInvoiceRecoveryReview" r ON r."jobId"=slots."jobId"
   WHERE r."id"=${scope.reviewId}::uuid
     AND r."connectionId"=${scope.connectionId}::uuid AND r."jobId"=${scope.jobId}::uuid
 `;
 if (slot?.occupied) {
   throw new SubscriptionConflictError("Withdraw the outstanding adoption intent for this invoice export before recording another.");
 }
}
export const adoptionAuthorizationInput=recoveryEligibilityInput.extend({reason:z.string().trim().min(1).max(1000),confirmed:z.literal(true)});
export async function recordInvoiceAdoptionIntent(context:PlatformAuthorizationContext,input:z.infer<typeof adoptionAuthorizationInput>){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true")throw new Error("Sandbox authorization unavailable");
 const v=adoptionAuthorizationInput.parse(input);
 const scope={connectionId:v.connectionId,jobId:v.jobId,reviewId:v.reviewId};
 // Recheck after the local preflight locks the job, since provider verification is asynchronous.
 await requireAvailableIntentSlot(db, scope);
 const evidence=await inspectInvoiceRecoveryEligibility(context,scope);
 if(!evidence.matchingEvidence)throw new SubscriptionConflictError("Recovery evidence changed. Inspect the candidate again.");
 return db.$transaction(async tx=>{
 const snapshot=await lockLocalAdoptionSnapshot(tx,scope,evidence.externalInvoiceId,evidence.externalVersion,evidence.verifiedAt);
 if(!snapshot)throw new SubscriptionConflictError("Local adoption snapshot changed. Inspect the candidate again.");
 await requireAvailableIntentSlot(tx, scope);
 const rows=await tx.$queryRaw<Array<{id:string}>>`
 INSERT INTO "CommercialAccountingInvoiceAdoptionAuthorization" ("reviewId","authorizedByIdentityId","authorizedByMembershipId","authorizationReason","verifiedAt","decision")
 VALUES (${v.reviewId}::uuid,${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,${v.reason},${evidence.verifiedAt}::timestamptz,'ADOPTION_INTENT_EXECUTION_DISABLED')
 ON CONFLICT ("reviewId") DO NOTHING RETURNING "id"
 `;
 if(rows.length!==1)throw new SubscriptionConflictError("Intent already recorded. Refresh recovery history.");
 const id=rows[0].id;
 await tx.$executeRaw`
 INSERT INTO "PlatformAuditEvent" ("id","actorIdentityId","actorMembershipId","action","entityType","entityId","reason","metadata")
 VALUES (gen_random_uuid(),${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,'accounting.invoice.adoption.intent','CommercialAccountingSyncJob',${v.jobId}::uuid,${v.reason},${JSON.stringify({authorizationId:id,reviewId:v.reviewId,connectionId:v.connectionId,externalInvoiceId:evidence.externalInvoiceId,externalVersion:evidence.externalVersion,decision:"ADOPTION_INTENT_EXECUTION_DISABLED"})}::jsonb)
 `;
 return {id,status:"REVIEW_REQUIRED",decision:"ADOPTION_INTENT_EXECUTION_DISABLED",adoptionEnabled:false,retryEnabled:false};
 },{maxWait:5000,timeout:10000});
}
