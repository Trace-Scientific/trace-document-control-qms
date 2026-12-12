import { z } from "zod";
import { db } from "../db";
import { SubscriptionConflictError } from "./subscriptions";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
export const recoveryInput=z.object({connectionId:z.string().uuid(),jobId:z.string().uuid(),reason:z.string().trim().min(1).max(1000),confirmed:z.literal(true)}).strict();
export async function recoverExpiredQuickBooksJob(context:PlatformAuthorizationContext,input:z.infer<typeof recoveryInput>){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true")throw new Error("Sandbox recovery disabled");
 const v=recoveryInput.parse(input);
 return db.$transaction(async tx=>{
 const rows=await tx.$queryRaw<Array<{id:string;operation:string;attemptCount:number}>>`
 UPDATE "CommercialAccountingSyncJob" j SET "status"='REVIEW_REQUIRED',"leaseExpiresAt"=NULL,"lastErrorCode"='LEASE_EXPIRED',"updatedAt"=clock_timestamp()
 FROM "CommercialAccountingConnection" a
 WHERE j."id"=${v.jobId}::uuid AND j."connectionId"=${v.connectionId}::uuid AND a."id"=j."connectionId"
 AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
 AND j."status"='PROCESSING' AND j."leaseExpiresAt"<=clock_timestamp()
 RETURNING j."id",j."operation",j."attemptCount"
 `;
 const job=rows[0];if(!job)throw new SubscriptionConflictError("Job is not eligible for expired lease recovery");
 await tx.$executeRaw`
 INSERT INTO "PlatformAuditEvent" ("id","actorIdentityId","actorMembershipId","action","entityType","entityId","reason","metadata")
 VALUES (gen_random_uuid(),${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,'accounting.sync.lease.recovered','CommercialAccountingSyncJob',${job.id}::uuid,${v.reason},${JSON.stringify({connectionId:v.connectionId,operation:job.operation,attemptCount:job.attemptCount,previousStatus:"PROCESSING",status:"REVIEW_REQUIRED"})}::jsonb)
 `;
 return {id:job.id,status:"REVIEW_REQUIRED" as const,retryEnabled:false};
 });
}
