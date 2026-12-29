import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db } from "../db";
import { requirePlatformAuthorization,type PlatformAuthorizationContext } from "./authorization";
import { recoveryEligibilityInput,inspectInvoiceRecoveryEligibility } from "./quickbooks-invoice-recovery-eligibility";

export async function lockLocalAdoptionSnapshot(tx:Prisma.TransactionClient,v:z.infer<typeof recoveryEligibilityInput>,externalInvoiceId:string,externalVersion:string,verifiedAt:string){
 await tx.$queryRaw`SELECT i."id" FROM "CommercialInvoice" i JOIN "CommercialAccountingInvoiceExportApproval" p ON p."invoiceId"=i."id" WHERE p."jobId"=${v.jobId}::uuid FOR UPDATE OF i`;
 const rows=await tx.$queryRaw<Array<{invoiceId:string;jobId:string;requestId:string}>>`
 SELECT i."id" AS "invoiceId",j."id" AS "jobId",j."requestId"
 FROM "CommercialAccountingInvoiceRecoveryReview" r
 JOIN "CommercialAccountingSyncJob" j ON j."id"=r."jobId" AND j."connectionId"=r."connectionId"
 JOIN "CommercialAccountingConnection" a ON a."id"=j."connectionId"
 JOIN "CommercialAccountingInvoiceExportApproval" p ON p."jobId"=j."id"
 JOIN "CommercialInvoice" i ON i."id"=p."invoiceId"
 JOIN "CommercialAccountingCustomerMap" c ON c."connectionId"=j."connectionId" AND c."customerAccountId"=i."customerAccountId" AND c."externalCustomerId"=p."externalCustomerId"
 JOIN "CommercialAccountingItemMap" m ON m."connectionId"=j."connectionId" AND m."purpose"='SUBSCRIPTION_SERVICE' AND m."externalItemId"=p."externalItemId"
 JOIN "CommercialAccountingEffectiveTaxConfiguration" t ON t."connectionId"=j."connectionId" AND t."externalTaxCodeId"=p."externalTaxCodeId" AND t."revision"=p."taxConfigurationRevision" AND t."treatment"='NON_TAXABLE_CONFIRMED'
 WHERE r."id"=${v.reviewId}::uuid AND j."id"=${v.jobId}::uuid AND j."connectionId"=${v.connectionId}::uuid
 AND r."externalInvoiceId"=${externalInvoiceId} AND r."externalVersion"=${externalVersion}
 AND r."decision"='MATCH_RECORDED_NO_ADOPTION'
 AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
 AND j."operation"='INVOICE_EXPORT' AND j."status"='REVIEW_REQUIRED' AND j."leaseExpiresAt" IS NULL
 AND i."status"='ISSUED' AND i."currency"='USD' AND i."baseAmountCents"=p."amountCents"
 AND i."invoiceNumber"=p."invoiceNumber" AND i."issuedAt"=p."issuedAt" AND i."dueAt"=p."dueAt"
 AND ${verifiedAt}::timestamptz BETWEEN clock_timestamp()-interval '60 seconds' AND clock_timestamp()
 AND NOT EXISTS(SELECT 1 FROM "CommercialAccountingInvoiceMap" x WHERE x."invoiceId"=i."id" OR (x."connectionId"=j."connectionId" AND x."externalInvoiceId"=${externalInvoiceId}))
 AND NOT EXISTS(SELECT 1 FROM "CommercialPayment" x WHERE x."invoiceId"=i."id")
 AND NOT EXISTS(SELECT 1 FROM "CommercialInvoiceCredit" x WHERE x."invoiceId"=i."id")
 AND NOT EXISTS(SELECT 1 FROM "CommercialAccountingSyncJob" x WHERE x."id"<>j."id" AND x."operation"='INVOICE_EXPORT' AND x."sourceKey"=i."id"::text AND x."status" IN ('PENDING','PROCESSING','SUCCEEDED','REVIEW_REQUIRED'))
 FOR UPDATE OF j
 `;
 return rows[0]??null;
}
export async function inspectTransactionalInvoiceAdoption(context:PlatformAuthorizationContext,input:z.infer<typeof recoveryEligibilityInput>){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 const v=recoveryEligibilityInput.parse(input);
 const evidence=await inspectInvoiceRecoveryEligibility(context,v);
 if(!evidence.matchingEvidence)return {...evidence,localSnapshotEligible:false};
 const snapshot=await db.$transaction(tx=>lockLocalAdoptionSnapshot(tx,v,evidence.externalInvoiceId,evidence.externalVersion,evidence.verifiedAt),{maxWait:5000,timeout:10000});
 return {...evidence,localSnapshotEligible:snapshot!==null,blockers:[...evidence.blockers,...(snapshot?[]:["LOCAL_TRANSACTIONAL_SNAPSHOT_CHANGED"])],adoptionEnabled:false,retryEnabled:false};
}
