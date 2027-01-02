import { db } from "../db";
import { SubscriptionConflictError } from "./subscriptions";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { verifyApprovedPaymentForExecution } from "./quickbooks-payment-preflight";

export async function executeApprovedQuickBooksPayment(context:PlatformAuthorizationContext,approvalId:string){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 const approved=await verifyApprovedPaymentForExecution(context,approvalId);
 return db.$transaction(async tx=>{
 if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true"||process.env.QBO_SANDBOX_PAYMENT_IMPORT_ENABLED!=="true")throw new Error("Sandbox payment import disabled");
 const credentials=await tx.$queryRaw<Array<{id:string}>>`
 SELECT a."id" FROM "CommercialAccountingConnection" a JOIN "CommercialAccountingCredential" c ON c."connectionId"=a."id"
 WHERE a."id"=${approved.connectionId}::uuid AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE' AND c."refreshExpiresAt">clock_timestamp() FOR UPDATE OF c
 `;
 if(!credentials.length)throw new Error("Authorized sandbox connection required");
 const invoices=await tx.$queryRaw<Array<{id:string}>>`
 SELECT "id" FROM "CommercialInvoice" WHERE "id" IN (SELECT (value->>'invoiceId')::uuid FROM jsonb_array_elements(${JSON.stringify(approved.allocations)}::jsonb)) ORDER BY "id" FOR UPDATE
 `;
 if(invoices.length!==approved.allocations.length)throw new Error("Invoice allocation changed");
 const eligible=await tx.$queryRaw<Array<{id:string}>>`
 SELECT p."id" FROM "CommercialAccountingPaymentApproval" p
 WHERE NOT p."withdrawn" AND p."id"=${approved.id}::uuid AND p."connectionId"=${approved.connectionId}::uuid
 AND ${approved.verifiedAt}::timestamptz BETWEEN clock_timestamp()-interval '60 seconds' AND clock_timestamp()
 AND NOT EXISTS (SELECT 1 FROM "CommercialAccountingPaymentMap" m WHERE m."connectionId"=p."connectionId" AND m."externalPaymentId"=p."externalPaymentId")
 FOR UPDATE OF p
 `;
 if(!eligible.length)throw new SubscriptionConflictError("Payment withdrawn, already posted or verification stale");
 for(const allocation of approved.allocations){
 const inserted=await tx.$queryRaw<Array<{id:string}>>`
 INSERT INTO "CommercialPayment" ("invoiceId","amountCents","receivedAt","method","reference","reason","createdByIdentityId")
 SELECT i."id",${allocation.amountCents},${approved.transactionDate}::date::timestamp AT TIME ZONE 'UTC','OTHER',${"QBO:"+approved.id},'Approved QuickBooks sandbox payment import',${context.platformIdentityId}::uuid
 FROM "CommercialInvoice" i JOIN "CommercialAccountingInvoiceMap" m ON m."invoiceId"=i."id"
 JOIN "CommercialAccountingCustomerMap" c ON c."connectionId"=m."connectionId" AND c."customerAccountId"=i."customerAccountId"
 WHERE i."id"=${allocation.invoiceId}::uuid AND i."status"='ISSUED' AND i."currency"=${approved.currency}
 AND m."connectionId"=${approved.connectionId}::uuid AND m."externalInvoiceId"=${allocation.externalInvoiceId}
 AND c."externalCustomerId"=${approved.externalCustomerId}
 AND commercial_invoice_remaining(i."id")>=${allocation.amountCents}
 AND NOT EXISTS (SELECT 1 FROM "CommercialPayment" p WHERE p."invoiceId"=i."id")
 RETURNING "id"
 `;
 if(inserted.length!==1)throw new Error("Payment allocation requires review");
 await tx.$executeRaw`
 INSERT INTO "CommercialAccountingPaymentMap" ("connectionId","paymentId","externalPaymentId","externalInvoiceId")
 VALUES (${approved.connectionId}::uuid,${inserted[0].id}::uuid,${approved.externalPaymentId},${allocation.externalInvoiceId})
 `;
 }
 await tx.$executeRaw`
 INSERT INTO "PlatformAuditEvent" ("id","actorIdentityId","actorMembershipId","action","entityType","entityId","reason","metadata")
 VALUES (gen_random_uuid(),${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,'accounting.payment.reconciliation.completed','CommercialAccountingPaymentApproval',${approved.id}::uuid,'Verified sandbox payment import',${JSON.stringify({connectionId:approved.connectionId,externalPaymentId:approved.externalPaymentId,externalVersion:approved.externalVersion,amountCents:approved.amountCents,allocationCount:approved.allocations.length})}::jsonb)
 `;
 return {id:approved.id,status:"SUCCEEDED" as const,allocationCount:approved.allocations.length};
 },{maxWait:5000,timeout:30000});
}
