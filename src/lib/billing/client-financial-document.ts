import type { NextRequest } from "next/server";
import { z } from "zod";
import { withClientBillingScope } from "./client-authorization";

export const documentInput=z.object({
 kind:z.enum(["invoice","receipt"]),
 id:z.string().uuid()
}).strict();

export async function getClientFinancialDocument(request:NextRequest,input:z.infer<typeof documentInput>){
 const v=documentInput.parse(input);
 return withClientBillingScope(request,"billing.read",async(tx,scope)=>{
 if(v.kind==="invoice"){
 const rows=await tx.$queryRaw<Array<Record<string,unknown>>>`
 SELECT i."invoiceNumber"::text AS "invoiceNumber",ca."displayName" AS "customerName",
 i."currency",i."baseAmountCents"::text AS "invoiceCents",i."status",
 i."issuedAt",i."dueAt",i."voidedAt",i."periodStartsAt",i."periodEndsAt",
 CASE WHEN i."status"='VOIDED' THEN '0' ELSE commercial_invoice_remaining(i."id")::text END AS "outstandingCents"
 FROM "CommercialInvoice" i JOIN "CustomerAccount" ca ON ca."id"=i."customerAccountId"
 WHERE i."customerAccountId"=${scope.customerAccountId}::uuid AND i."id"=${v.id}::uuid
 AND i."issuedAt" IS NOT NULL AND i."status" IN ('ISSUED','VOIDED')
 `;
 return rows[0]??null;
 }
 const rows=await tx.$queryRaw<Array<Record<string,unknown>>>`
 SELECT i."invoiceNumber"::text AS "invoiceNumber",ca."displayName" AS "customerName",
 i."currency",p."amountCents"::text AS "paymentCents",p."receivedAt",p."method",
 r."createdAt" AS "reversedAt"
 FROM "CommercialPayment" p JOIN "CommercialInvoice" i ON i."id"=p."invoiceId"
 JOIN "CustomerAccount" ca ON ca."id"=i."customerAccountId"
 LEFT JOIN "CommercialPaymentReversal" r ON r."paymentId"=p."id"
 WHERE i."customerAccountId"=${scope.customerAccountId}::uuid AND p."id"=${v.id}::uuid
 AND i."issuedAt" IS NOT NULL AND i."status" IN ('ISSUED','VOIDED')
 `;
 return rows[0]??null;
 });
}
