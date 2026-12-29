import { z } from "zod";
import { db } from "../db";
import { SubscriptionConflictError } from "./subscriptions";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { verifyQuickBooksPayment } from "./quickbooks-payment-verification";

const id=z.string().regex(/^[0-9]{1,200}$/);
const allocation=z.object({externalInvoiceId:id,invoiceId:z.string().uuid(),amountCents:z.number().int().positive().max(2147483647)}).strict();
export const paymentApprovalInput=z.object({connectionId:z.string().uuid(),externalPaymentId:id,expectedPreviousApprovalId:z.string().uuid().nullish(),expectedVersion:z.string().regex(/^[0-9]{1,100}$/),expectedCustomerId:id,expectedDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),expectedAmountCents:z.number().int().positive().max(2147483647),expectedAllocations:z.array(allocation).min(1).max(500),approvalReason:z.string().trim().min(1).max(1000),confirmed:z.literal(true)}).strict();
function canonical(rows:z.infer<typeof allocation>[]){return JSON.stringify(rows.map(r=>({externalInvoiceId:r.externalInvoiceId,invoiceId:r.invoiceId.toLowerCase(),amountCents:r.amountCents})).sort((a,b)=>a.externalInvoiceId.localeCompare(b.externalInvoiceId)));}
export async function approveQuickBooksPayment(context:PlatformAuthorizationContext,input:z.infer<typeof paymentApprovalInput>){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true")throw new Error("Sandbox authorization disabled");
 const v=paymentApprovalInput.parse(input);
 const verified=await verifyQuickBooksPayment(context,v.connectionId,v.externalPaymentId);
 const p=verified.payment;
 if(!verified.matching.preparationEligible||verified.externalVersion!==v.expectedVersion||p.externalCustomerId!==v.expectedCustomerId||p.transactionDate!==v.expectedDate||p.currency!=="USD"||Math.abs(p.totalAmount*100-v.expectedAmountCents)>0.000001)throw new Error("Payment changed or requires review");
 const allocations=z.array(allocation).min(1).max(500).parse(verified.matching.matches.map(m=>({externalInvoiceId:m.externalInvoiceId,invoiceId:m.invoiceId,amountCents:m.amountCents})));
 if(canonical(allocations)!==canonical(v.expectedAllocations))throw new Error("Payment allocations changed");
 return db.$transaction(async tx=>{
 const credentials=await tx.$queryRaw<Array<{id:string}>>`
 SELECT a."id" FROM "CommercialAccountingConnection" a JOIN "CommercialAccountingCredential" c ON c."connectionId"=a."id"
 WHERE a."id"=${v.connectionId}::uuid AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE' AND c."refreshExpiresAt">clock_timestamp() FOR UPDATE OF c
 `;
 if(!credentials.length)throw new Error("Authorized sandbox connection required");
 const [prior]=await tx.$queryRaw<{id:string;revision:number;withdrawn:boolean}[]>`
 SELECT "id","revision","withdrawn" FROM "CommercialAccountingPaymentApproval" WHERE "connectionId"=${v.connectionId}::uuid AND "externalPaymentId"=${v.externalPaymentId} ORDER BY "revision" DESC LIMIT 1 FOR UPDATE
 `;
 if((prior?.id??null)!==(v.expectedPreviousApprovalId??null)||prior&&!prior.withdrawn)throw new SubscriptionConflictError("Approval history changed. Withdraw any current unposted approval, then verify again.");
 const revision=(prior?.revision??0)+1;
 const invoices=await tx.$queryRaw<Array<{id:string}>>`
 SELECT "id" FROM "CommercialInvoice" WHERE "id" IN (SELECT (value->>'invoiceId')::uuid FROM jsonb_array_elements(${JSON.stringify(allocations)}::jsonb)) ORDER BY "id" FOR UPDATE
 `;
 if(invoices.length!==allocations.length)throw new Error("Invoice allocation changed");
 const approvals=await tx.$queryRaw<Array<{id:string}>>`
 INSERT INTO "CommercialAccountingPaymentApproval" ("connectionId","externalPaymentId","externalVersion","externalCustomerId","currency","amountCents","transactionDate","allocations","approvedByIdentityId","approvalReason","verifiedAt","revision","previousApprovalId")
 VALUES (${v.connectionId}::uuid,${p.externalPaymentId},${verified.externalVersion},${p.externalCustomerId},'USD',${v.expectedAmountCents},${p.transactionDate}::date,${JSON.stringify(allocations)}::jsonb,${context.platformIdentityId}::uuid,${v.approvalReason},${verified.verifiedAt}::timestamptz,${revision},${prior?.id??null}::uuid)
 ON CONFLICT DO NOTHING RETURNING "id"
 `;
 const approved=approvals[0];if(!approved)throw new Error("Payment approval already exists");
 await tx.$executeRaw`
 INSERT INTO "PlatformAuditEvent" ("id","actorIdentityId","actorMembershipId","action","entityType","entityId","reason","metadata")
 VALUES (gen_random_uuid(),${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,'accounting.payment.reconciliation.approved','CommercialAccountingPaymentApproval',${approved.id}::uuid,${v.approvalReason},${JSON.stringify({connectionId:v.connectionId,externalPaymentId:p.externalPaymentId,externalVersion:verified.externalVersion,amountCents:v.expectedAmountCents,allocationCount:allocations.length,revision,previousApprovalId:prior?.id??null})}::jsonb)
 `;
 return {id:approved.id,status:"APPROVED" as const};
 });
}
