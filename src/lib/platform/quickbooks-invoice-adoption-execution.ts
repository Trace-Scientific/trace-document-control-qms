import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { lockLocalAdoptionSnapshot } from "./quickbooks-invoice-adoption-preflight";
import { recoveryEligibilityInput } from "./quickbooks-invoice-recovery-eligibility";
import { requirePlatformAuthorization,type PlatformAuthorizationContext } from "./authorization";

export const adoptionExecutionInput=recoveryEligibilityInput.extend({authorizationId:z.string().uuid(),confirmed:z.literal(true),reason:z.string().trim().min(1).max(1000)});
type ExecutionInput=z.infer<typeof adoptionExecutionInput>;

// Internal transaction foundation. No route or caller enables this function.
// An intent record is not execution authorization.
async function applyVerifiedAdoption(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,v:ExecutionInput,evidence:{externalInvoiceId:string;externalVersion:string;verifiedAt:string}){
 const scope={connectionId:v.connectionId,jobId:v.jobId,reviewId:v.reviewId};
 const snapshot=await lockLocalAdoptionSnapshot(tx,scope,evidence.externalInvoiceId,evidence.externalVersion,evidence.verifiedAt);
 if(!snapshot)throw new Error("Adoption snapshot changed");
 const authorized=await tx.$queryRaw<Array<{id:string}>>`
 SELECT a."id" FROM "CommercialAccountingInvoiceAdoptionAuthorization" a
 WHERE a."id"=${v.authorizationId}::uuid AND a."reviewId"=${v.reviewId}::uuid
 AND a."decision"='ADOPTION_INTENT_EXECUTION_DISABLED'
 AND a."authorizedAt"<=${evidence.verifiedAt}::timestamptz
 AND NOT EXISTS (
   SELECT 1 FROM "CommercialAccountingInvoiceAdoptionWithdrawal" w WHERE w."authorizationId"=a."id"
 )
 `;
 if(authorized.length!==1)throw new Error("Adoption intent unavailable");
 const mapped=await tx.$executeRaw`
 INSERT INTO "CommercialAccountingInvoiceMap" ("connectionId","invoiceId","externalInvoiceId")
 VALUES (${v.connectionId}::uuid,${snapshot.invoiceId}::uuid,${evidence.externalInvoiceId}) ON CONFLICT DO NOTHING
 `;
 if(mapped!==1)throw new Error("Mapping conflict");
 const completed=await tx.$executeRaw`
 UPDATE "CommercialAccountingSyncJob" SET "status"='SUCCEEDED',"leaseExpiresAt"=NULL,"lastErrorCode"=NULL,"updatedAt"=clock_timestamp()
 WHERE "id"=${v.jobId}::uuid AND "connectionId"=${v.connectionId}::uuid AND "status"='REVIEW_REQUIRED' AND "operation"='INVOICE_EXPORT'
 `;
 if(completed!==1)throw new Error("Job completion conflict");
 await tx.$executeRaw`
 INSERT INTO "PlatformAuditEvent" ("id","actorIdentityId","actorMembershipId","action","entityType","entityId","reason","metadata")
 VALUES (gen_random_uuid(),${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,'accounting.invoice.adoption.completed','CommercialAccountingSyncJob',${v.jobId}::uuid,${v.reason},${JSON.stringify({connectionId:v.connectionId,authorizationId:v.authorizationId,reviewId:v.reviewId,invoiceId:snapshot.invoiceId,externalInvoiceId:evidence.externalInvoiceId,externalVersion:evidence.externalVersion,requestId:snapshot.requestId})}::jsonb)
 `;
 return {id:v.jobId,status:"SUCCEEDED" as const,externalInvoiceId:evidence.externalInvoiceId};
}

// Keep the transaction implementation referenced but inaccessible until a
// separate execution authorization and provider acceptance are implemented.
export async function executeInvoiceAdoption(context:PlatformAuthorizationContext,input:ExecutionInput){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 adoptionExecutionInput.parse(input);
 void applyVerifiedAdoption;
 throw new Error("Invoice adoption execution disabled pending provider acceptance and execution authorization");
}
