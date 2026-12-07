import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { claimInvoiceExport, markInvoiceExportForReview } from "./quickbooks-invoice-jobs";
import { lockInvoiceExecutionSnapshot } from "./quickbooks-invoice-preflight";
import { verifySandboxInvoiceReferences } from "./quickbooks-invoice-external-preflight";
import { inspectSandboxQuickBooksInvoiceDuplicates } from "./quickbooks-invoice-duplicates";
import { createSandboxQuickBooksInvoice } from "./quickbooks-invoice-create";
import { getQuickBooksSandboxAccessToken } from "./quickbooks-credentials";

export async function executeInvoiceExport(context:PlatformAuthorizationContext,jobId:string){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 const claim=await claimInvoiceExport(context,jobId);
 if(!claim)throw new Error("Invoice execution claim unavailable");
 let failure:"PREFLIGHT_UNAVAILABLE"|"SOURCE_CHANGED"|"DUPLICATE_CANDIDATE"|"OUTCOME_UNCERTAIN"="PREFLIGHT_UNAVAILABLE";
 try{
 const token=await getQuickBooksSandboxAccessToken(context,claim.connectionId);
 return await db.$transaction(async tx=>{
 const snapshot=await lockInvoiceExecutionSnapshot(tx,claim.id,claim.attemptCount);
 if(!snapshot){failure="SOURCE_CHANGED";throw new Error("Invoice eligibility changed");}
 await verifySandboxInvoiceReferences(snapshot,token);
 const duplicate=await inspectSandboxQuickBooksInvoiceDuplicates({realmId:snapshot.realmId,accessToken:token,invoiceNumber:snapshot.invoiceNumber});
 if(duplicate.duplicateDetected){failure="DUPLICATE_CANDIDATE";throw new Error("Duplicate invoice requires review");}
 failure="SOURCE_CHANGED";
 const current=await lockInvoiceExecutionSnapshot(tx,claim.id,claim.attemptCount);
 if(!current||JSON.stringify(current)!==JSON.stringify(snapshot))throw new Error("Invoice eligibility changed");
 failure="OUTCOME_UNCERTAIN";
 const created=await createSandboxQuickBooksInvoice({realmId:snapshot.realmId,accessToken:token,requestId:snapshot.requestId,customerId:snapshot.customerId,itemId:snapshot.itemId,invoiceNumber:snapshot.invoiceNumber,amountCents:snapshot.amountCents,issuedDate:snapshot.issuedAt.toISOString().slice(0,10),dueDate:snapshot.dueAt.toISOString().slice(0,10),nonTaxableCodeId:snapshot.taxCodeId});
 const mapped=await tx.$executeRaw`
 INSERT INTO "CommercialAccountingInvoiceMap" ("connectionId","invoiceId","externalInvoiceId")
 VALUES (${claim.connectionId}::uuid,${snapshot.invoiceId}::uuid,${created.id}) ON CONFLICT DO NOTHING
 `;
 if(mapped!==1)throw new Error("External invoice mapping requires review");
 const completed=await tx.$executeRaw`
 UPDATE "CommercialAccountingSyncJob" SET "status"='SUCCEEDED',"leaseExpiresAt"=NULL,"lastErrorCode"=NULL,"updatedAt"=CURRENT_TIMESTAMP
 WHERE "id"=${claim.id}::uuid AND "status"='PROCESSING' AND "attemptCount"=${claim.attemptCount} AND "leaseExpiresAt">clock_timestamp()
 `;
 if(completed!==1)throw new Error("Invoice execution completion unconfirmed");
 await tx.$executeRaw`
 INSERT INTO "PlatformAuditEvent" ("id","platformIdentityId","platformMembershipId","action","entityType","entityId","reason","metadata")
 VALUES (gen_random_uuid(),${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,'accounting.invoice.export.completed','CommercialInvoice',${snapshot.invoiceId}::uuid,'Verified sandbox invoice export',${JSON.stringify({jobId:claim.id,requestId:claim.requestId,connectionId:claim.connectionId,externalInvoiceId:created.id,docNumber:created.docNumber})}::jsonb)
 `;
 return {id:claim.id,status:"SUCCEEDED" as const,externalInvoiceId:created.id};
 },{maxWait:5000,timeout:55000});
 }catch{
 const recorded=await markInvoiceExportForReview(context,claim.id,claim.attemptCount,failure);
 return {id:claim.id,status:recorded?"REVIEW_REQUIRED" as const:"OUTCOME_UNCONFIRMED" as const};
 }
}
