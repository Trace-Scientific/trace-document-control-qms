import { readQuickBooksAuditEvents, type AccountingEventCursor } from "./quickbooks-audit-events";
import { inspectSynchronizationRetryPolicy } from "./quickbooks-retry-policy";
import { z } from "zod";
import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";

export async function inspectQuickBooksOperations(context:PlatformAuthorizationContext,connectionId:string){
 requirePlatformAuthorization(context,{permission:"platform.subscription.read"});
 z.string().uuid().parse(connectionId);
 return db.$transaction(async tx=>{
 const connections=await tx.$queryRaw<Array<{id:string;status:string;accessExpiresAt:Date|null;refreshExpiresAt:Date|null}>>`
 SELECT a."id",c."accessExpiresAt",c."refreshExpiresAt",
 CASE WHEN c."connectionId" IS NULL THEN 'DISCONNECTED'
 WHEN c."refreshExpiresAt"<=CURRENT_TIMESTAMP THEN 'REAUTHORIZATION_REQUIRED'
 WHEN c."accessExpiresAt"<=CURRENT_TIMESTAMP+interval '2 minutes' THEN 'REFRESH_REQUIRED'
 ELSE 'CREDENTIALS_AVAILABLE' END AS "status"
 FROM "CommercialAccountingConnection" a LEFT JOIN "CommercialAccountingCredential" c ON c."connectionId"=a."id"
 WHERE a."id"=${connectionId}::uuid AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
 `;
 const connection=connections[0];if(!connection)return null;
 const counts=await tx.$queryRaw<Array<{operation:string;status:string;count:number;expiredCount:number}>>`
 SELECT "operation","status",count(*)::integer AS "count",count(*) FILTER (WHERE "status"='PROCESSING' AND "leaseExpiresAt"<=CURRENT_TIMESTAMP)::integer AS "expiredCount"
 FROM "CommercialAccountingSyncJob" WHERE "connectionId"=${connectionId}::uuid GROUP BY "operation","status" ORDER BY "operation","status"
 `;
 const jobs=await tx.$queryRaw<Array<{id:string;operation:string;sourceKey:string;status:string;attemptCount:number;nextAttemptAt:Date;leaseExpiresAt:Date|null;updatedAt:Date;lastErrorCode:string|null;expired:boolean;hasOutstandingIntent:boolean}>>`
 SELECT j."id",j."operation",j."sourceKey",j."status",j."attemptCount",j."nextAttemptAt",
   j."leaseExpiresAt",j."updatedAt",j."lastErrorCode",
   COALESCE(j."status"='PROCESSING' AND j."leaseExpiresAt"<=CURRENT_TIMESTAMP,false) AS "expired",
   COALESCE(intent."outstandingCount">0,false) AS "hasOutstandingIntent"
 FROM "CommercialAccountingSyncJob" j
 LEFT JOIN "CommercialAccountingInvoiceAdoptionIntentCount" intent ON intent."jobId"=j."id"
 WHERE j."connectionId"=${connectionId}::uuid
 ORDER BY CASE WHEN j."status"='REVIEW_REQUIRED'
   OR (j."status"='PROCESSING' AND j."leaseExpiresAt"<=CURRENT_TIMESTAMP) THEN 0
   WHEN j."status"='FAILED' THEN 1 ELSE 2 END,j."updatedAt" DESC,j."id" LIMIT 501
 `;
 const reviews = await tx.$queryRaw<Array<{
   id: string; jobId: string; externalInvoiceId: string; externalVersion: string;
   reviewedByIdentityId: string; reviewedByMembershipId: string; reviewReason: string;
   verifiedAt: Date; reviewedAt: Date; decision: string;
   authorizationId: string | null; intentRecordedAt: Date | null; intentWithdrawnAt: Date | null;
   intentWithdrawnByIdentityId: string | null; intentWithdrawalReason: string | null;
 }>>`
   SELECT r."id",r."jobId",r."externalInvoiceId",r."externalVersion",r."reviewedByIdentityId",r."reviewedByMembershipId",
     r."reviewReason",r."verifiedAt",r."reviewedAt",r."decision",
     a."id" AS "authorizationId",a."authorizedAt" AS "intentRecordedAt",w."withdrawnAt" AS "intentWithdrawnAt",
     w."actorIdentityId" AS "intentWithdrawnByIdentityId",w."reason" AS "intentWithdrawalReason"
   FROM "CommercialAccountingInvoiceRecoveryReview" r
   LEFT JOIN "CommercialAccountingInvoiceAdoptionAuthorization" a ON a."reviewId"=r."id"
   LEFT JOIN "CommercialAccountingInvoiceAdoptionWithdrawal" w ON w."authorizationId"=a."id"
   WHERE r."connectionId"=${connectionId}::uuid
   ORDER BY r."reviewedAt" DESC,r."id" LIMIT 501
 `;
 const { events, nextCursor } = await readQuickBooksAuditEvents(tx, connectionId);
 return {events,eventsTruncated:nextCursor!==null,nextEventCursor:nextCursor,reviews:reviews.slice(0,500),reviewsTruncated:reviews.length>500,connection,counts,jobs:jobs.slice(0,500).map(job=>({...job,retryPolicy:inspectSynchronizationRetryPolicy(job)})),truncated:jobs.length>500,observedAt:new Date().toISOString(),liveProviderHealthVerified:false,retryEnabled:false};
 },{isolationLevel:"RepeatableRead"});
}


export async function pageQuickBooksAuditEvents(
  context: PlatformAuthorizationContext,
  connectionId: string,
  cursor: AccountingEventCursor,
) {
  requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
  return db.$transaction(async tx => {
    const available = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "CommercialAccountingConnection" WHERE "id"=${connectionId}::uuid
        AND "provider"='QUICKBOOKS_ONLINE' AND "environment"='SANDBOX'
    `;
    return available.length ? readQuickBooksAuditEvents(tx, connectionId, cursor) : null;
  }, { isolationLevel: "RepeatableRead" });
}
