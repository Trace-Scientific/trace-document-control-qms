import { Prisma } from "@prisma/client";
import { z } from "zod";

export type InvoiceExecutionSnapshot={realmId:string;invoiceId:string;invoiceNumber:string;requestId:string;customerId:string;itemId:string;taxCodeId:string;taxCodeName:string;amountCents:number;issuedAt:Date;dueAt:Date};
export async function lockInvoiceExecutionSnapshot(tx:Prisma.TransactionClient,jobId:string,attemptCount:number):Promise<InvoiceExecutionSnapshot|null>{
 if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true"||process.env.QBO_SANDBOX_INVOICE_EXECUTION_ENABLED!=="true")throw new Error("Sandbox invoice execution disabled");
 z.string().uuid().parse(jobId);z.number().int().positive().parse(attemptCount);
 // Match the approval service lock order: credential, invoice, job.
 const credentials=await tx.$queryRaw<Array<{connectionId:string}>>`
 SELECT c."connectionId" FROM "CommercialAccountingCredential" c JOIN "CommercialAccountingSyncJob" j ON j."connectionId"=c."connectionId"
 JOIN "CommercialAccountingConnection" a ON a."id"=c."connectionId"
 WHERE j."id"=${jobId}::uuid AND j."operation"='INVOICE_EXPORT' AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE' AND c."accessExpiresAt">clock_timestamp()+interval '60 seconds' FOR UPDATE OF c
 `;
 if(!credentials.length)return null;
 const invoices=await tx.$queryRaw<Array<{id:string}>>`
 SELECT i."id" FROM "CommercialInvoice" i JOIN "CommercialAccountingInvoiceExportApproval" p ON p."invoiceId"=i."id" WHERE p."jobId"=${jobId}::uuid FOR UPDATE OF i
 `;
 if(!invoices.length)return null;
 const rows=await tx.$queryRaw<InvoiceExecutionSnapshot[]>`
 SELECT a."realmId",i."id" AS "invoiceId",p."invoiceNumber"::text,j."requestId",p."externalCustomerId" AS "customerId",p."externalItemId" AS "itemId",p."externalTaxCodeId" AS "taxCodeId",tc."externalTaxCodeName" AS "taxCodeName",p."amountCents",p."issuedAt",p."dueAt"
 FROM "CommercialAccountingSyncJob" j
 JOIN "CommercialAccountingInvoiceExportApproval" p ON p."jobId"=j."id"
 JOIN "CommercialInvoice" i ON i."id"=p."invoiceId"
 JOIN "CommercialAccountingConnection" a ON a."id"=j."connectionId"
 JOIN "CommercialAccountingCustomerMap" cm ON cm."connectionId"=a."id" AND cm."customerAccountId"=i."customerAccountId" AND cm."externalCustomerId"=p."externalCustomerId"
 JOIN "CommercialAccountingItemMap" im ON im."connectionId"=a."id" AND im."purpose"='SUBSCRIPTION_SERVICE' AND im."externalItemId"=p."externalItemId"
 JOIN "CommercialAccountingInvoiceTaxConfiguration" t ON t."connectionId"=a."id" AND t."treatment"='NON_TAXABLE_CONFIRMED'
 JOIN "CommercialAccountingTaxCodeMap" tc ON tc."connectionId"=a."id" AND tc."externalTaxCodeId"=p."externalTaxCodeId"
 WHERE j."id"=${jobId}::uuid AND j."connectionId"=${credentials[0].connectionId}::uuid AND j."operation"='INVOICE_EXPORT' AND j."status"='PROCESSING' AND j."attemptCount"=${attemptCount} AND j."leaseExpiresAt">clock_timestamp()+interval '60 seconds'
 AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
 AND j."sourceKey"=i."id"::text AND i."status"='ISSUED' AND i."currency"='USD' AND p."currency"=i."currency" AND p."taxTreatment"='NON_TAXABLE_CONFIRMED'
 AND i."invoiceNumber"=p."invoiceNumber" AND i."baseAmountCents"=p."amountCents" AND p."amountCents">0 AND i."issuedAt"=p."issuedAt" AND i."dueAt"=p."dueAt"
 AND NOT EXISTS (SELECT 1 FROM "CommercialAccountingInvoiceMap" m WHERE m."invoiceId"=i."id")
 AND NOT EXISTS (SELECT 1 FROM "CommercialPayment" pay WHERE pay."invoiceId"=i."id")
 AND NOT EXISTS (SELECT 1 FROM "CommercialInvoiceCredit" cr WHERE cr."invoiceId"=i."id")
 AND NOT EXISTS (SELECT 1 FROM "CommercialAccountingInvoiceExportApproval" op JOIN "CommercialAccountingSyncJob" oj ON oj."id"=op."jobId" WHERE op."invoiceId"=i."id" AND oj."id"<>j."id" AND oj."status" IN ('PROCESSING','SUCCEEDED','REVIEW_REQUIRED'))
 FOR UPDATE OF j
 `;
 return rows[0]??null;
}
