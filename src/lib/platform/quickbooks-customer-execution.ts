import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { claimCustomerExport,markCustomerExportForReview } from "./quickbooks-export-jobs";
import { searchQuickBooksCustomers } from "./quickbooks-customer-mapping";
import { getQuickBooksSandboxAccessToken } from "./quickbooks-credentials";
import { createSandboxQuickBooksCustomer } from "./quickbooks-customer-create";

export async function executeCustomerExport(context:PlatformAuthorizationContext,jobId:string){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 const job=await claimCustomerExport(context,jobId);
 if(!job)throw new Error("Customer export unavailable");
 const review=async(code:"OUTCOME_UNCERTAIN"|"DUPLICATE_CANDIDATE"|"MAPPING_CONFLICT"|"SOURCE_CHANGED")=>{
  await markCustomerExportForReview(context,job.id,job.attemptCount,code);
  return {id:job.id,status:"REVIEW_REQUIRED"};
 };
 try{
  const rows=await db.$queryRaw<Array<{displayName:string;realmId:string}>>`
   SELECT ca."displayName",a."realmId" FROM "CustomerAccount" ca CROSS JOIN "CommercialAccountingConnection" a
   WHERE ca."id"=${job.sourceKey}::uuid AND a."id"=${job.connectionId}::uuid AND a."environment"='SANDBOX'
   AND NOT EXISTS (SELECT 1 FROM "CommercialAccountingCustomerMap" m WHERE m."connectionId"=a."id" AND m."customerAccountId"=ca."id")
  `;
  const source=rows[0];
  if(!source)return review("SOURCE_CHANGED");
  const name=source.displayName.trim();
  const candidates=await searchQuickBooksCustomers(context,job.connectionId,name);
  if(candidates.truncated||candidates.data.length>0)return review("DUPLICATE_CANDIDATE");
  const token=await getQuickBooksSandboxAccessToken(context,job.connectionId);
  return await db.$transaction(async tx=>{
   const locked=await tx.$queryRaw<Array<{id:string}>>`
    SELECT j."id" FROM "CommercialAccountingSyncJob" j JOIN "CommercialAccountingCredential" c ON c."connectionId"=j."connectionId"
    JOIN "CustomerAccount" ca ON ca."id"=${job.sourceKey}::uuid
    WHERE j."id"=${job.id}::uuid AND j."status"='PROCESSING' AND j."attemptCount"=${job.attemptCount}
    AND j."leaseExpiresAt">CURRENT_TIMESTAMP+interval '30 seconds' AND ca."displayName"=${source.displayName}
    AND NOT EXISTS (SELECT 1 FROM "CommercialAccountingCustomerMap" m WHERE m."connectionId"=j."connectionId" AND m."customerAccountId"=ca."id")
    FOR UPDATE OF j,c,ca
   `;
   if(!locked.length)throw new Error("Export claim or source changed");
   const customer=await createSandboxQuickBooksCustomer({realmId:source.realmId,accessToken:token,requestId:job.requestId,displayName:name});
   const count=await tx.$executeRaw`
    INSERT INTO "CommercialAccountingCustomerMap" ("connectionId","customerAccountId","externalCustomerId")
    VALUES (${job.connectionId}::uuid,${job.sourceKey}::uuid,${customer.id}) ON CONFLICT DO NOTHING
   `;
   if(count!==1)throw new Error("Customer mapping conflict");
   await tx.$executeRaw`
    UPDATE "CommercialAccountingSyncJob" SET "status"='SUCCEEDED',"leaseExpiresAt"=NULL,"lastErrorCode"=NULL,"updatedAt"=CURRENT_TIMESTAMP
    WHERE "id"=${job.id}::uuid
   `;
   await tx.$executeRaw`
    INSERT INTO "PlatformAuditEvent" ("id","platformIdentityId","platformMembershipId","action","entityType","entityId","reason","metadata")
    VALUES (gen_random_uuid(),${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,'accounting.customer.export.completed','CustomerAccount',${job.sourceKey}::uuid,'Confirmed sandbox customer creation',${JSON.stringify({jobId:job.id,requestId:job.requestId,connectionId:job.connectionId,externalCustomerId:customer.id})}::jsonb)
   `;
   return {id:job.id,status:"SUCCEEDED"};
  },{maxWait:5000,timeout:25000});
 }catch{return review("OUTCOME_UNCERTAIN");}
}
