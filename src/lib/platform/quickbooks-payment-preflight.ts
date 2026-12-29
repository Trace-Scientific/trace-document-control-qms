import { z } from "zod";
import { db } from "../db";
import { SubscriptionConflictError } from "./subscriptions";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { verifyQuickBooksPayment } from "./quickbooks-payment-verification";

const allocation=z.object({externalInvoiceId:z.string().regex(/^[0-9]{1,200}$/),invoiceId:z.string().uuid(),amountCents:z.number().int().positive().max(2147483647)});
const allocations=z.array(allocation).min(1).max(500);
function canonical(value:unknown){
 return JSON.stringify(allocations.parse(value).map(a=>({externalInvoiceId:a.externalInvoiceId,invoiceId:a.invoiceId.toLowerCase(),amountCents:a.amountCents})).sort((a,b)=>a.externalInvoiceId.localeCompare(b.externalInvoiceId)));
}
export async function verifyApprovedPaymentForExecution(context:PlatformAuthorizationContext,approvalId:string){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true"||process.env.QBO_SANDBOX_PAYMENT_IMPORT_ENABLED!=="true")throw new Error("Sandbox payment import disabled");
 z.string().uuid().parse(approvalId);
 const rows=await db.$queryRaw<Array<{id:string;connectionId:string;externalPaymentId:string;externalVersion:string;externalCustomerId:string;currency:string;amountCents:number;transactionDate:string;allocations:unknown}>>`
 SELECT p."id",p."connectionId",p."externalPaymentId",p."externalVersion",p."externalCustomerId",p."currency",p."amountCents",p."transactionDate"::text,p."allocations"
 FROM "CommercialAccountingPaymentApproval" p JOIN "CommercialAccountingConnection" a ON a."id"=p."connectionId"
 WHERE NOT p."withdrawn" AND p."id"=${approvalId}::uuid AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
 AND NOT EXISTS (SELECT 1 FROM "CommercialAccountingPaymentMap" m WHERE m."connectionId"=p."connectionId" AND m."externalPaymentId"=p."externalPaymentId")
 `;
 const approved=rows[0];if(!approved)throw new SubscriptionConflictError("Current unposted sandbox approval required");
 const verified=await verifyQuickBooksPayment(context,approved.connectionId,approved.externalPaymentId);
 const p=verified.payment;
 if(!verified.matching.preparationEligible||verified.externalVersion!==approved.externalVersion||p.externalCustomerId!==approved.externalCustomerId||p.currency!==approved.currency||p.transactionDate!==approved.transactionDate||Math.abs(p.totalAmount*100-approved.amountCents)>0.000001)throw new Error("Approved payment changed or requires review");
 if(canonical(approved.allocations)!==canonical(verified.matching.matches.map(m=>({externalInvoiceId:m.externalInvoiceId,invoiceId:m.invoiceId,amountCents:m.amountCents}))))throw new Error("Approved allocations changed");
 return {...approved,allocations:allocations.parse(approved.allocations),verifiedAt:verified.verifiedAt};
}
