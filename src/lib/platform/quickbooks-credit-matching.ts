import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { verifyQuickBooksCreditMemo } from "./quickbooks-credit-discovery";

export async function inspectQuickBooksCreditMatching(context:PlatformAuthorizationContext,connectionId:string,externalCreditMemoId:string){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 const memo=await verifyQuickBooksCreditMemo(context,connectionId,externalCreditMemoId);
 const blockers:string[]=[];
 const cents=Math.round(memo.totalAmount*100);
 if(cents<=0||Math.abs(memo.totalAmount*100-cents)>0.000001)blockers.push("INVALID_CREDIT_AMOUNT");
 if(memo.currency!=="USD")blockers.push("UNSUPPORTED_CURRENCY");
 const date=new Date(memo.transactionDate+"T00:00:00Z");
 if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==memo.transactionDate||date.getTime()>Date.now())blockers.push("INVALID_TRANSACTION_DATE");
 if(memo.remainingCredit===null||memo.remainingCredit!==0||(memo.balance!==null&&memo.balance!==0))blockers.push("UNAPPLIED_OR_UNVERIFIED_CREDIT");
 const links=[...memo.links,...memo.lines.flatMap(l=>l.links)];
 const invoiceIds=[...new Set(links.filter(l=>l.transactionType==="Invoice").map(l=>l.externalTransactionId))];
 if(invoiceIds.length!==1||links.some(l=>l.transactionType!=="Invoice"))blockers.push("AMBIGUOUS_CREDIT_APPLICATION");
 const externalInvoiceId=invoiceIds.length===1?invoiceIds[0]:null;
 const rows=externalInvoiceId?await db.$queryRaw<Array<{invoiceId:string;currency:string;status:string;remainingCents:number;customerMatches:boolean;hasCredits:boolean}>>`
 SELECT i."id" AS "invoiceId",i."currency",i."status",commercial_invoice_remaining(i."id")::integer AS "remainingCents",
 EXISTS(SELECT 1 FROM "CommercialAccountingCustomerMap" c WHERE c."connectionId"=m."connectionId" AND c."customerAccountId"=i."customerAccountId" AND c."externalCustomerId"=${memo.externalCustomerId}) AS "customerMatches",
 EXISTS(SELECT 1 FROM "CommercialInvoiceCredit" c WHERE c."invoiceId"=i."id") AS "hasCredits"
 FROM "CommercialAccountingInvoiceMap" m JOIN "CommercialInvoice" i ON i."id"=m."invoiceId"
 WHERE m."connectionId"=${connectionId}::uuid AND m."externalInvoiceId"=${externalInvoiceId}
 `:[];
 const invoice=rows[0]??null;
 if(!invoice)blockers.push("INVOICE_MAPPING_REQUIRED");
 else{
 if(!invoice.customerMatches||invoice.status!=="ISSUED"||invoice.currency!==memo.currency)blockers.push("INVOICE_ELIGIBILITY_MISMATCH");
 if(invoice.hasCredits)blockers.push("EXISTING_CREDIT_REVIEW_REQUIRED");
 if(cents>invoice.remainingCents)blockers.push("CREDIT_EXCEEDS_BALANCE");
 }
 const mapped=await db.$queryRaw<Array<{creditId:string}>>`
 SELECT "creditId" FROM "CommercialAccountingCreditMap" WHERE "connectionId"=${connectionId}::uuid AND "externalCreditMemoId"=${externalCreditMemoId}
 `;
 if(mapped.length)blockers.push("CREDIT_ALREADY_MAPPED");
 // CreditMemo links alone do not establish the applied amount. Require independent
 // application evidence before allowing any approval or ledger mutation.
 blockers.push("CREDIT_APPLICATION_EVIDENCE_REQUIRED");
 return {memo,invoice,externalInvoiceId,amountCents:cents,blockers,preparationEligible:false,executionEnabled:false};
}
