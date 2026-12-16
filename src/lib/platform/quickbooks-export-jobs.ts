import { z } from "zod";
import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";

export async function claimCustomerExport(context:PlatformAuthorizationContext,jobId:string){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true")throw new Error("QuickBooks sandbox unavailable");
 z.string().uuid().parse(jobId);
 return db.$transaction(async tx=>{
  const rows=await tx.$queryRaw<Array<{id:string;connectionId:string;sourceKey:string;requestId:string;attemptCount:number}>>`
   UPDATE "CommercialAccountingSyncJob" j SET "status"='PROCESSING',"attemptCount"="attemptCount"+1,
    "leaseExpiresAt"=CURRENT_TIMESTAMP+interval '5 minutes',"updatedAt"=CURRENT_TIMESTAMP
   WHERE j."id"=${jobId}::uuid AND j."operation"='CUSTOMER_EXPORT' AND j."status"='PENDING'
   AND j."nextAttemptAt"<=CURRENT_TIMESTAMP AND EXISTS (
    SELECT 1 FROM "CommercialAccountingConnection" a JOIN "CommercialAccountingCredential" c ON c."connectionId"=a."id"
    WHERE a."id"=j."connectionId" AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE' AND c."refreshExpiresAt">CURRENT_TIMESTAMP
   ) RETURNING j."id",j."connectionId",j."sourceKey",j."requestId",j."attemptCount"
  `;
  return rows[0]??null;
 });
}

export async function markCustomerExportForReview(context:PlatformAuthorizationContext,jobId:string,attemptCount:number,errorCode:"OUTCOME_UNCERTAIN"|"DUPLICATE_CANDIDATE"|"MAPPING_CONFLICT"|"SOURCE_CHANGED"){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 z.string().uuid().parse(jobId);z.number().int().positive().parse(attemptCount);
 return db.$executeRaw`
 UPDATE "CommercialAccountingSyncJob" SET "status"='REVIEW_REQUIRED',"leaseExpiresAt"=NULL,"lastErrorCode"=${errorCode},"updatedAt"=CURRENT_TIMESTAMP
 WHERE "id"=${jobId}::uuid AND "operation"='CUSTOMER_EXPORT' AND "status"='PROCESSING' AND "attemptCount"=${attemptCount}
 `;
}

export async function recoverExpiredCustomerExportClaims(context:PlatformAuthorizationContext){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 return db.$executeRaw`
 UPDATE "CommercialAccountingSyncJob" j SET "status"='REVIEW_REQUIRED',"leaseExpiresAt"=NULL,"lastErrorCode"='OUTCOME_UNCERTAIN',"updatedAt"=CURRENT_TIMESTAMP
 WHERE j."operation"='CUSTOMER_EXPORT' AND j."status"='PROCESSING' AND j."leaseExpiresAt"<=CURRENT_TIMESTAMP
 AND EXISTS (SELECT 1 FROM "CommercialAccountingConnection" a WHERE a."id"=j."connectionId" AND a."environment"='SANDBOX')
 `;
}
