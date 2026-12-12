import { z } from "zod";
import { db } from "../db";
import { requirePlatformAuthorization,type PlatformAuthorizationContext } from "./authorization";
import { getQuickBooksSandboxAccessToken } from "./quickbooks-credentials";
import { inspectSandboxQuickBooksInvoiceDuplicates } from "./quickbooks-invoice-duplicates";
import { searchQuickBooksCustomers } from "./quickbooks-customer-mapping";

export const outcomeInspectionInput=z.object({connectionId:z.string().uuid(),jobId:z.string().uuid()}).strict();
export async function inspectQuickBooksExportOutcome(context:PlatformAuthorizationContext,input:z.infer<typeof outcomeInspectionInput>){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true")throw new Error("Sandbox inspection disabled");
 const v=outcomeInspectionInput.parse(input);
 const rows=await db.$queryRaw<Array<{operation:string;sourceKey:string;realmId:string;attemptCount:number;requestId:string}>>`
 SELECT j."operation",j."sourceKey",j."attemptCount",j."requestId",a."realmId"
 FROM "CommercialAccountingSyncJob" j JOIN "CommercialAccountingConnection" a ON a."id"=j."connectionId"
 WHERE j."id"=${v.jobId}::uuid AND j."connectionId"=${v.connectionId}::uuid AND j."status"='REVIEW_REQUIRED'
 AND j."operation" IN ('CUSTOMER_EXPORT','INVOICE_EXPORT') AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
 `;
 const job=rows[0];if(!job)throw new Error("Export outcome inspection unavailable");
 z.string().uuid().parse(job.sourceKey);
 let candidates:Array<{id:string;label:string}>=[],mappedId:string|null=null,truncated=false;
 if(job.operation==="INVOICE_EXPORT"){
 const sources=await db.$queryRaw<Array<{invoiceNumber:string;externalInvoiceId:string|null}>>`
 SELECT p."invoiceNumber"::text,m."externalInvoiceId" FROM "CommercialAccountingInvoiceExportApproval" p
 LEFT JOIN "CommercialAccountingInvoiceMap" m ON m."invoiceId"=p."invoiceId" AND m."connectionId"=${v.connectionId}::uuid
 WHERE p."jobId"=${v.jobId}::uuid AND p."invoiceId"=${job.sourceKey}::uuid
 `;
 const source=sources[0];if(!source)throw new Error("Invoice approval unavailable");
 mappedId=source.externalInvoiceId;
 const token=await getQuickBooksSandboxAccessToken(context,v.connectionId);
 const found=await inspectSandboxQuickBooksInvoiceDuplicates({realmId:job.realmId,accessToken:token,invoiceNumber:source.invoiceNumber});
 candidates=found.externalInvoiceIds.map(id=>({id,label:found.docNumber}));
 truncated=found.resultsMayBeIncomplete;
 }else{
 const sources=await db.$queryRaw<Array<{displayName:string;externalCustomerId:string|null}>>`
 SELECT c."displayName",m."externalCustomerId" FROM "CustomerAccount" c
 LEFT JOIN "CommercialAccountingCustomerMap" m ON m."customerAccountId"=c."id" AND m."connectionId"=${v.connectionId}::uuid
 WHERE c."id"=${job.sourceKey}::uuid
 `;
 const source=sources[0];if(!source)throw new Error("Customer source unavailable");
 mappedId=source.externalCustomerId;
 const found=await searchQuickBooksCustomers(context,v.connectionId,source.displayName);
 candidates=found.data.map(c=>({id:c.id,label:c.displayName}));truncated=found.truncated;
 }
 return {id:v.jobId,operation:job.operation,requestId:job.requestId,attemptCount:job.attemptCount,mappedId,candidates,truncated,observedAt:new Date().toISOString(),status:"REVIEW_REQUIRED",outcomeProven:false,retryEnabled:false,mappingEnabled:false,limitations:["SEARCH_CANDIDATES_NOT_PROOF_OF_CREATION","ABSENCE_NOT_PROOF_OF_FAILURE",...(job.operation==="CUSTOMER_EXPORT"?["CURRENT_NAME_ONLY","ACTIVE_CUSTOMERS_ONLY"]:[])]};
}
