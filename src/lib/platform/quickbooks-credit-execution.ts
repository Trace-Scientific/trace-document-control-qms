import { z } from "zod";
import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { revalidateCreditApprovalSnapshot } from "./quickbooks-credit-approval";

const enabled=()=>process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED==="true"&&process.env.QBO_SANDBOX_CREDIT_IMPORT_ENABLED==="true";
export async function executeApprovedQuickBooksCredit(context:PlatformAuthorizationContext,approvalId:string){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 z.string().uuid().parse(approvalId);
 if(!enabled())throw new Error("Sandbox credit posting disabled");
 const rows=await db.$queryRaw<Array<{connectionId:string;externalCreditMemoId:string;externalApplicationId:string;expectedCreditVersion:string;expectedApplicationVersion:string;expectedCustomerId:string;expectedExternalInvoiceId:string;expectedInvoiceId:string;expectedAmountCents:number;expectedDate:string;approvalReason:string}>>`
 SELECT p."connectionId",p."externalCreditMemoId",p."externalApplicationId",p."externalCreditVersion" AS "expectedCreditVersion",p."externalApplicationVersion" AS "expectedApplicationVersion",p."externalCustomerId" AS "expectedCustomerId",p."externalInvoiceId" AS "expectedExternalInvoiceId",p."invoiceId" AS "expectedInvoiceId",p."amountCents" AS "expectedAmountCents",p."transactionDate"::text AS "expectedDate",p."approvalReason"
 FROM "CommercialAccountingCreditApproval" p JOIN "CommercialAccountingConnection" a ON a."id"=p."connectionId"
 WHERE p."id"=${approvalId}::uuid AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
 `;
 const approved=rows[0];if(!approved)throw new Error("Credit approval unavailable");
 const review=await revalidateCreditApprovalSnapshot(context,{...approved,confirmed:true});
 if(!review.preparationEligible||review.evidence.providerValidationRequired)return {id:approvalId,status:"REVIEW_REQUIRED" as const,blockers:review.blockers};
 return db.$transaction(async tx=>{
 if(!enabled())throw new Error("Sandbox credit posting disabled");
 const credentials=await tx.$queryRaw<Array<{id:string}>>`
 SELECT a."id" FROM "CommercialAccountingConnection" a JOIN "CommercialAccountingCredential" c ON c."connectionId"=a."id"
 WHERE a."id"=${approved.connectionId}::uuid AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE' AND c."refreshExpiresAt">clock_timestamp() FOR UPDATE OF c
 `;
 if(!credentials.length)throw new Error("Authorized sandbox connection required");
 await tx.$queryRaw`SELECT "id" FROM "CommercialInvoice" WHERE "id"=${approved.expectedInvoiceId}::uuid FOR UPDATE`;
 const credits=await tx.$queryRaw<Array<{id:string}>>`
 INSERT INTO "CommercialInvoiceCredit" ("invoiceId","amountCents","reference","reason","createdByIdentityId")
 SELECT i."id",p."amountCents",'QBO:'||p."id"::text,'Approved QuickBooks sandbox credit reconciliation',${context.platformIdentityId}::uuid
 FROM "CommercialAccountingCreditApproval" p JOIN "CommercialInvoice" i ON i."id"=p."invoiceId"
 JOIN "CommercialAccountingInvoiceMap" m ON m."invoiceId"=i."id" AND m."connectionId"=p."connectionId" AND m."externalInvoiceId"=p."externalInvoiceId"
 JOIN "CommercialAccountingCustomerMap" c ON c."connectionId"=p."connectionId" AND c."customerAccountId"=i."customerAccountId" AND c."externalCustomerId"=p."externalCustomerId"
 WHERE p."id"=${approvalId}::uuid AND i."status"='ISSUED' AND i."currency"='USD'
 AND ${review.evidence.verifiedAt}::timestamptz BETWEEN clock_timestamp()-interval '60 seconds' AND clock_timestamp()
 AND commercial_invoice_remaining(i."id")>=p."amountCents"
 AND NOT EXISTS (SELECT 1 FROM "CommercialInvoiceCredit" x WHERE x."invoiceId"=i."id")
 AND NOT EXISTS (SELECT 1 FROM "CommercialAccountingCreditMap" x WHERE x."connectionId"=p."connectionId" AND x."externalCreditMemoId"=p."externalCreditMemoId")
 RETURNING "id"
 `;
 const credit=credits[0];if(!credit)throw new Error("Credit eligibility changed");
 await tx.$executeRaw`
 INSERT INTO "CommercialAccountingCreditMap" ("connectionId","creditId","externalCreditMemoId")
 VALUES (${approved.connectionId}::uuid,${credit.id}::uuid,${approved.externalCreditMemoId})
 `;
 await tx.$executeRaw`
 INSERT INTO "PlatformAuditEvent" ("id","platformIdentityId","platformMembershipId","action","entityType","entityId","reason","metadata")
 VALUES (gen_random_uuid(),${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,'accounting.credit.reconciliation.completed','CommercialAccountingCreditApproval',${approvalId}::uuid,'Approved sandbox credit posted',${JSON.stringify({creditId:credit.id,connectionId:approved.connectionId,externalCreditMemoId:approved.externalCreditMemoId,externalApplicationId:approved.externalApplicationId,amountCents:approved.expectedAmountCents})}::jsonb)
 `;
 return {id:approvalId,status:"SUCCEEDED" as const,creditId:credit.id};
 },{maxWait:5000,timeout:30000});
}
