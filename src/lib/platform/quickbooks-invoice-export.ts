import { z } from "zod";
import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";

const approval=z.object({connectionId:z.string().uuid(),invoiceId:z.string().uuid(),expectedInvoiceNumber:z.string().regex(/^[0-9]{1,19}$/),expectedAmountCents:z.number().int().positive().max(2147483647),expectedCustomerId:z.string().regex(/^[0-9]{1,200}$/),expectedItemId:z.string().regex(/^[0-9]{1,200}$/),expectedTaxCodeId:z.string().regex(/^[0-9]{1,200}$/),taxVerificationReason:z.string().trim().min(1).max(1000),approvalReason:z.string().trim().min(1).max(1000)}).strict();
export async function queueQuickBooksInvoiceExport(context:PlatformAuthorizationContext,input:z.infer<typeof approval>){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true")throw new Error("Sandbox authorization disabled");
 const v=approval.parse(input);
 return db.$transaction(async tx=>{
 const connection=await tx.$queryRaw<Array<{id:string}>>`
 SELECT a."id" FROM "CommercialAccountingConnection" a JOIN "CommercialAccountingCredential" c ON c."connectionId"=a."id"
 WHERE a."id"=${v.connectionId}::uuid AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE' AND c."refreshExpiresAt">CURRENT_TIMESTAMP FOR UPDATE OF c
 `;
 if(!connection.length)throw new Error("Authorized sandbox connection required");
 const invoice=await tx.$queryRaw<Array<{id:string}>>`
 SELECT "id" FROM "CommercialInvoice" WHERE "id"=${v.invoiceId}::uuid AND "status"='ISSUED' FOR UPDATE
 `;
 if(!invoice.length)throw new Error("Issued invoice required");
 const jobs=await tx.$queryRaw<Array<{id:string;requestId:string}>>`
 INSERT INTO "CommercialAccountingSyncJob" ("connectionId","operation","sourceKey","status")
 VALUES (${v.connectionId}::uuid,'INVOICE_EXPORT',${v.invoiceId},'PENDING')
 ON CONFLICT DO NOTHING RETURNING "id","requestId"
 `;
 const job=jobs[0];
 if(!job)throw new Error("Invoice export request already exists");
 const count=await tx.$executeRaw`
 INSERT INTO "CommercialAccountingInvoiceExportApproval" ("jobId","invoiceId","externalCustomerId","externalItemId","externalTaxCodeId","invoiceNumber","currency","amountCents","issuedAt","dueAt","taxTreatment","taxVerificationReason","approvalReason","approvedByIdentityId")
 SELECT ${job.id}::uuid,i."id",${v.expectedCustomerId},${v.expectedItemId},${v.expectedTaxCodeId},i."invoiceNumber",i."currency",i."baseAmountCents",i."issuedAt",i."dueAt",'NON_TAXABLE_CONFIRMED',${v.taxVerificationReason},${v.approvalReason},${context.platformIdentityId}::uuid
 FROM "CommercialInvoice" i WHERE i."id"=${v.invoiceId}::uuid AND i."invoiceNumber"::text=${v.expectedInvoiceNumber} AND i."baseAmountCents"=${v.expectedAmountCents}
 `;
 if(count!==1)throw new Error("Invoice changed since review");
 await tx.$executeRaw`
 INSERT INTO "PlatformAuditEvent" ("id","platformIdentityId","platformMembershipId","action","entityType","entityId","reason","metadata")
 VALUES (gen_random_uuid(),${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,'accounting.invoice.export.requested','CommercialInvoice',${v.invoiceId}::uuid,${v.approvalReason},${JSON.stringify({jobId:job.id,requestId:job.requestId,connectionId:v.connectionId})}::jsonb)
 `;
 return {id:job.id,requestId:job.requestId,status:"PENDING"};
 });
}
