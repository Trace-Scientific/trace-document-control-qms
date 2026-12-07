import { z } from "zod";
import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";

export async function queueQuickBooksCustomerExport(context:PlatformAuthorizationContext,input:{connectionId:string;customerAccountId:string;reason:string}){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true")throw new Error("QuickBooks sandbox unavailable");
 const connectionId=z.string().uuid().parse(input.connectionId);
 const customerAccountId=z.string().uuid().parse(input.customerAccountId);
 const reason=z.string().trim().min(1).max(1000).parse(input.reason);
 return db.$transaction(async tx=>{
  const connection=await tx.$queryRaw<Array<{id:string}>>`
   SELECT a."id" FROM "CommercialAccountingConnection" a JOIN "CommercialAccountingCredential" c ON c."connectionId"=a."id"
   WHERE a."id"=${connectionId}::uuid AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE' AND c."refreshExpiresAt">CURRENT_TIMESTAMP
   FOR UPDATE OF c
  `;
  if(!connection.length)throw new Error("QuickBooks connection unavailable");
  const rows=await tx.$queryRaw<Array<{id:string;requestId:string}>>`
   INSERT INTO "CommercialAccountingSyncJob" ("connectionId","operation","sourceKey")
   SELECT ${connectionId}::uuid,'CUSTOMER_EXPORT',ca."id"::text FROM "CustomerAccount" ca
   WHERE ca."id"=${customerAccountId}::uuid AND NOT EXISTS (
    SELECT 1 FROM "CommercialAccountingCustomerMap" m WHERE m."connectionId"=${connectionId}::uuid AND m."customerAccountId"=ca."id"
   )
   ON CONFLICT ("connectionId","operation","sourceKey") DO NOTHING RETURNING "id","requestId"
  `;
  const job=rows[0];
  if(!job)throw new Error("Customer unavailable, already mapped or export already requested");
  await tx.$executeRaw`
   INSERT INTO "PlatformAuditEvent" ("id","platformIdentityId","platformMembershipId","action","entityType","entityId","reason","metadata")
   VALUES (gen_random_uuid(),${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,'accounting.customer.export.requested','CustomerAccount',${customerAccountId}::uuid,${reason},${JSON.stringify({connectionId,jobId:job.id,requestId:job.requestId})}::jsonb)
  `;
  return {id:job.id,requestId:job.requestId,status:"PENDING"};
 });
}
