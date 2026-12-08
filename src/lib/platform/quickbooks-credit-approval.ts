import { z } from "zod";
import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { inspectCreditApplicationEvidence } from "./quickbooks-credit-application";

const id=z.string().regex(/^[0-9]{1,200}$/);
const version=z.string().regex(/^[0-9]{1,100}$/);
export const creditApprovalInput=z.object({
 connectionId:z.string().uuid(),externalCreditMemoId:id,externalApplicationId:id,
 expectedCreditVersion:version,expectedApplicationVersion:version,expectedCustomerId:id,
 expectedExternalInvoiceId:id,expectedInvoiceId:z.string().uuid(),
 expectedAmountCents:z.number().int().positive().max(2147483647),
 expectedDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
 approvalReason:z.string().trim().min(1).max(1000),confirmed:z.literal(true)
}).strict();
type Input=z.infer<typeof creditApprovalInput>;
export async function revalidateCreditApprovalSnapshot(context:PlatformAuthorizationContext,input:Input){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 const v=creditApprovalInput.parse(input);
 const evidence=await inspectCreditApplicationEvidence(context,v.connectionId,v.externalCreditMemoId,v.externalApplicationId);
 const m=evidence.memo;
 const blockers=[...evidence.blockers];
 if(evidence.providerValidationRequired)blockers.push("PROVIDER_APPLICATION_VALIDATION_REQUIRED");
 if(m.externalVersion!==v.expectedCreditVersion||evidence.application.externalVersion!==v.expectedApplicationVersion||m.externalCustomerId!==v.expectedCustomerId||m.transactionDate!==v.expectedDate||m.currency!=="USD"||Math.abs(m.totalAmount*100-v.expectedAmountCents)>0.000001||evidence.candidateInvoiceId!==v.expectedExternalInvoiceId)blockers.push("APPROVAL_SNAPSHOT_CHANGED");
 const date=new Date(m.transactionDate+"T00:00:00Z");
 if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==m.transactionDate||date.getTime()>Date.now())blockers.push("INVALID_TRANSACTION_DATE");
 const rows=await db.$queryRaw<Array<{id:string;remainingCents:number;hasCredits:boolean;alreadyMapped:boolean}>>`
 SELECT i."id",commercial_invoice_remaining(i."id")::integer AS "remainingCents",
 EXISTS(SELECT 1 FROM "CommercialInvoiceCredit" x WHERE x."invoiceId"=i."id") AS "hasCredits",
 EXISTS(SELECT 1 FROM "CommercialAccountingCreditMap" x WHERE x."connectionId"=m."connectionId" AND x."externalCreditMemoId"=${v.externalCreditMemoId}) AS "alreadyMapped"
 FROM "CommercialInvoice" i JOIN "CommercialAccountingInvoiceMap" m ON m."invoiceId"=i."id"
 JOIN "CommercialAccountingCustomerMap" c ON c."connectionId"=m."connectionId" AND c."customerAccountId"=i."customerAccountId"
 WHERE i."id"=${v.expectedInvoiceId}::uuid AND i."status"='ISSUED' AND i."currency"='USD'
 AND m."connectionId"=${v.connectionId}::uuid AND m."externalInvoiceId"=${v.expectedExternalInvoiceId} AND c."externalCustomerId"=${v.expectedCustomerId}
 `;
 const invoice=rows[0]??null;
 if(!invoice)blockers.push("INVOICE_ELIGIBILITY_MISMATCH");
 else{
 if(invoice.remainingCents<v.expectedAmountCents)blockers.push("CREDIT_EXCEEDS_BALANCE");
 if(invoice.hasCredits)blockers.push("EXISTING_CREDIT_REVIEW_REQUIRED");
 if(invoice.alreadyMapped)blockers.push("CREDIT_ALREADY_MAPPED");
 }
 return {evidence,invoice,blockers:[...new Set(blockers)],preparationEligible:blockers.length===0&&evidence.preparationEligible,executionEnabled:false};
}
export async function approveQuickBooksCredit(context:PlatformAuthorizationContext,input:Input){
 const v=creditApprovalInput.parse(input);
 const review=await revalidateCreditApprovalSnapshot(context,v);
 if(!review.preparationEligible||review.evidence.providerValidationRequired)return {status:"REVIEW_REQUIRED" as const,blockers:review.blockers};
 return db.$transaction(async tx=>{
 const credentials=await tx.$queryRaw<Array<{id:string}>>`
 SELECT a."id" FROM "CommercialAccountingConnection" a JOIN "CommercialAccountingCredential" c ON c."connectionId"=a."id"
 WHERE a."id"=${v.connectionId}::uuid AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE' AND c."refreshExpiresAt">clock_timestamp() FOR UPDATE OF c
 `;
 if(!credentials.length)throw new Error("Authorized sandbox connection required");
 const approvals=await tx.$queryRaw<Array<{id:string}>>`
 INSERT INTO "CommercialAccountingCreditApproval" ("connectionId","invoiceId","externalCreditMemoId","externalCreditVersion","externalApplicationId","externalApplicationVersion","externalInvoiceId","externalCustomerId","currency","amountCents","transactionDate","approvedByIdentityId","approvalReason","verifiedAt")
 VALUES (${v.connectionId}::uuid,${v.expectedInvoiceId}::uuid,${v.externalCreditMemoId},${v.expectedCreditVersion},${v.externalApplicationId},${v.expectedApplicationVersion},${v.expectedExternalInvoiceId},${v.expectedCustomerId},'USD',${v.expectedAmountCents},${v.expectedDate}::date,${context.platformIdentityId}::uuid,${v.approvalReason},${review.evidence.verifiedAt}::timestamptz)
 ON CONFLICT DO NOTHING RETURNING "id"
 `;
 const approved=approvals[0];if(!approved)throw new Error("Credit approval already exists");
 await tx.$executeRaw`
 INSERT INTO "PlatformAuditEvent" ("id","platformIdentityId","platformMembershipId","action","entityType","entityId","reason","metadata")
 VALUES (gen_random_uuid(),${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,'accounting.credit.reconciliation.approved','CommercialAccountingCreditApproval',${approved.id}::uuid,${v.approvalReason},${JSON.stringify({connectionId:v.connectionId,externalCreditMemoId:v.externalCreditMemoId,externalApplicationId:v.externalApplicationId,amountCents:v.expectedAmountCents})}::jsonb)
 `;
 return {id:approved.id,status:"APPROVED" as const};
 });

}
