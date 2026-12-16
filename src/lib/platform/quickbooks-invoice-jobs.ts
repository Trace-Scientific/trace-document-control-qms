import { z } from "zod";
import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";

export async function claimInvoiceExport(context:PlatformAuthorizationContext,jobId:string){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true"||process.env.QBO_SANDBOX_INVOICE_EXECUTION_ENABLED!=="true")throw new Error("Sandbox invoice execution disabled");
 z.string().uuid().parse(jobId);
 return db.$transaction(async tx=>{
 const invoices=await tx.$queryRaw<Array<{id:string}>>`
 SELECT i."id" FROM "CommercialInvoice" i JOIN "CommercialAccountingInvoiceExportApproval" p ON p."invoiceId"=i."id"
 WHERE p."jobId"=${jobId}::uuid AND i."status"='ISSUED' FOR UPDATE OF i
 `;
 if(!invoices.length)return null;
 const rows=await tx.$queryRaw<Array<{id:string;connectionId:string;requestId:string;attemptCount:number;invoiceId:string}>>`
 UPDATE "CommercialAccountingSyncJob" j SET "status"='PROCESSING',"attemptCount"=j."attemptCount"+1,"leaseExpiresAt"=CURRENT_TIMESTAMP+interval '5 minutes',"updatedAt"=CURRENT_TIMESTAMP
 FROM "CommercialAccountingInvoiceExportApproval" p,"CommercialAccountingConnection" a,"CommercialAccountingCredential" c
 WHERE j."id"=${jobId}::uuid AND p."jobId"=j."id" AND p."externalTaxCodeId" IS NOT NULL
 AND j."operation"='INVOICE_EXPORT' AND j."status"='PENDING' AND j."attemptCount"=0 AND j."nextAttemptAt"<=CURRENT_TIMESTAMP
 AND a."id"=j."connectionId" AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
 AND c."connectionId"=a."id" AND c."refreshExpiresAt">CURRENT_TIMESTAMP
 AND NOT EXISTS (SELECT 1 FROM "CommercialAccountingInvoiceMap" m WHERE m."invoiceId"=p."invoiceId")
 AND NOT EXISTS (SELECT 1 FROM "CommercialAccountingInvoiceExportApproval" other JOIN "CommercialAccountingSyncJob" oj ON oj."id"=other."jobId" WHERE other."invoiceId"=p."invoiceId" AND oj."id"<>j."id" AND oj."status" IN ('PROCESSING','SUCCEEDED','REVIEW_REQUIRED'))
 RETURNING j."id",j."connectionId",j."requestId",j."attemptCount",p."invoiceId"
 `;
 return rows[0]??null;
 });
}
const reviewCode=z.enum(["OUTCOME_UNCERTAIN","DUPLICATE_CANDIDATE","MAPPING_CONFLICT","SOURCE_CHANGED","TAX_CODE_CHANGED","PREFLIGHT_UNAVAILABLE","LEASE_EXPIRED"]);
export async function markInvoiceExportForReview(context:PlatformAuthorizationContext,jobId:string,attemptCount:number,errorCode:z.infer<typeof reviewCode>){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 z.string().uuid().parse(jobId);z.number().int().positive().parse(attemptCount);reviewCode.parse(errorCode);
 const count=await db.$executeRaw`
 UPDATE "CommercialAccountingSyncJob" j SET "status"='REVIEW_REQUIRED',"leaseExpiresAt"=NULL,"lastErrorCode"=${errorCode},"updatedAt"=CURRENT_TIMESTAMP
 FROM "CommercialAccountingConnection" a WHERE j."id"=${jobId}::uuid AND j."operation"='INVOICE_EXPORT' AND j."status"='PROCESSING' AND j."attemptCount"=${attemptCount} AND a."id"=j."connectionId" AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
 `;
 return count===1;
}
export async function recoverExpiredInvoiceExportClaims(context:PlatformAuthorizationContext){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 return db.$executeRaw`
 UPDATE "CommercialAccountingSyncJob" j SET "status"='REVIEW_REQUIRED',"leaseExpiresAt"=NULL,"lastErrorCode"='LEASE_EXPIRED',"updatedAt"=CURRENT_TIMESTAMP
 FROM "CommercialAccountingConnection" a WHERE j."operation"='INVOICE_EXPORT' AND j."status"='PROCESSING' AND j."leaseExpiresAt"<=CURRENT_TIMESTAMP AND a."id"=j."connectionId" AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
 `;
}
