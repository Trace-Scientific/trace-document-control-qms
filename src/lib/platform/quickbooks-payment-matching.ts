import { z } from "zod";
import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
const id=z.string().regex(/^[0-9]{1,200}$/);
const amount=z.number().finite().nonnegative().max(21474836.47);
const candidate=z.object({externalPaymentId:id,transactionDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),externalCustomerId:id,currency:z.string().nullable(),totalAmount:amount,unappliedAmount:amount.nullable(),lines:z.array(z.object({amount,links:z.array(z.object({externalTransactionId:id,transactionType:z.string()})).max(100)})).max(500)});
function cents(n:number){const c=Math.round(n*100);if(Math.abs(n*100-c)>0.000001)throw new Error("Unsupported payment precision");return c;}
export async function matchQuickBooksPayment(context:PlatformAuthorizationContext,connectionId:string,input:z.infer<typeof candidate>){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 z.string().uuid().parse(connectionId);
 const p=candidate.parse(input);
 const blockers=new Set<string>();
 if(p.currency!=="USD")blockers.add("CURRENCY_REVIEW_REQUIRED");
 if(p.unappliedAmount===null||p.unappliedAmount!==0)blockers.add("UNAPPLIED_FUNDS_REVIEW_REQUIRED");
 const date=new Date(p.transactionDate+"T00:00:00Z");
 if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==p.transactionDate||date.getTime()>Date.now())blockers.add("PAYMENT_DATE_REVIEW_REQUIRED");
 const allocations=new Map<string,number>();
 for(const line of p.lines){
  if(line.links.length!==1||line.links[0].transactionType!=="Invoice"||line.amount<=0){blockers.add("UNSUPPORTED_ALLOCATION");continue;}
  const key=line.links[0].externalTransactionId;
  allocations.set(key,(allocations.get(key)??0)+cents(line.amount));
 }
 if(!allocations.size||[...allocations.values()].reduce((a,b)=>a+b,0)!==cents(p.totalAmount))blockers.add("ALLOCATION_TOTAL_MISMATCH");
 const rows=await db.$queryRaw<Array<{externalInvoiceId:string;invoiceId:string;status:string;currency:string;customerMatches:boolean;remainingCents:number;alreadyMapped:boolean;hasLocalPayments:boolean}>>`
 SELECT m."externalInvoiceId",i."id" AS "invoiceId",i."status",i."currency",
 EXISTS(SELECT 1 FROM "CommercialAccountingCustomerMap" cm WHERE cm."connectionId"=m."connectionId" AND cm."customerAccountId"=i."customerAccountId" AND cm."externalCustomerId"=${p.externalCustomerId}) AS "customerMatches",
 commercial_invoice_remaining(i."id")::integer AS "remainingCents",
 EXISTS(SELECT 1 FROM "CommercialAccountingPaymentMap" pm WHERE pm."connectionId"=m."connectionId" AND pm."externalPaymentId"=${p.externalPaymentId} AND pm."externalInvoiceId"=m."externalInvoiceId") AS "alreadyMapped",
 EXISTS(SELECT 1 FROM "CommercialPayment" pay WHERE pay."invoiceId"=i."id") AS "hasLocalPayments"
 FROM "CommercialAccountingInvoiceMap" m JOIN "CommercialInvoice" i ON i."id"=m."invoiceId"
 JOIN "CommercialAccountingConnection" a ON a."id"=m."connectionId"
 WHERE m."connectionId"=${connectionId}::uuid AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
 `;
 const matches=[...allocations].map(([externalInvoiceId,amountCents])=>{
 const row=rows.find(r=>r.externalInvoiceId===externalInvoiceId);
 const issues:string[]=[];
 if(!row)issues.push("INVOICE_MAPPING_REQUIRED");
 else{
 if(row.status!=="ISSUED"||row.currency!==p.currency||!row.customerMatches)issues.push("INVOICE_ELIGIBILITY_MISMATCH");
 if(row.alreadyMapped)issues.push("PAYMENT_ALREADY_MAPPED");
 if(row.hasLocalPayments)issues.push("EXISTING_PAYMENT_REVIEW_REQUIRED");
 if(amountCents>row.remainingCents)issues.push("ALLOCATION_EXCEEDS_BALANCE");
 }
 issues.forEach(issue=>blockers.add(issue));
 return {externalInvoiceId,invoiceId:row?.invoiceId??null,amountCents,remainingCents:row?.remainingCents??null,issues};
 });
 return {externalPaymentId:p.externalPaymentId,matches,blockers:[...blockers],preparationEligible:blockers.size===0,executionEnabled:false};
}
