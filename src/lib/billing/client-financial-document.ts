import type { Prisma } from "@prisma/client";
import { z } from "zod";

export const documentInput=z.object({
 kind:z.enum(["invoice","receipt","credit"]),
 id:z.string().uuid()
}).strict();

export const invoiceDocumentFilename = "trace-qms-invoice.csv";

export function invoiceDocumentRows(data: Record<string, unknown>) {
 const fields = [
  "customerName", "invoiceNumber", "currency", "invoiceCents", "status", "issuedAt", "dueAt",
  "voidedAt", "periodStartsAt", "periodEndsAt", "outstandingCents",
 ];
 return [["Trace QMS", "Invoice"], ["Field", "Value"], ...fields.map(key => [key, data[key]])];
}

export async function readClientFinancialDocument(tx: Prisma.TransactionClient, customerAccountId: string, input: z.infer<typeof documentInput>) {
 const v = documentInput.parse(input);
 if(v.kind==="invoice"){
 const rows=await tx.$queryRaw<Array<Record<string,unknown>>>`
 SELECT i."invoiceNumber"::text AS "invoiceNumber",ca."displayName" AS "customerName",
 i."currency",i."baseAmountCents"::text AS "invoiceCents",i."status",
 i."issuedAt",i."dueAt",i."voidedAt",i."periodStartsAt",i."periodEndsAt",
 CASE WHEN i."status"='VOIDED' THEN '0' ELSE commercial_invoice_remaining(i."id")::text END AS "outstandingCents"
 FROM "CommercialInvoice" i JOIN "CustomerAccount" ca ON ca."id"=i."customerAccountId"
 WHERE i."customerAccountId"=${customerAccountId}::uuid AND i."id"=${v.id}::uuid
 AND i."issuedAt" IS NOT NULL AND i."status" IN ('ISSUED','VOIDED')
 `;
 return rows[0]??null;
 }
 if (v.kind === "credit") {
   const [credit] = await tx.$queryRaw<Array<Record<string, unknown>>>`
     SELECT ca."displayName" AS "customerName",i."invoiceNumber"::text AS "invoiceNumber",i."currency",
       c."id" AS "creditId",c."amountCents"::text AS "creditCents",c."createdAt" AS "appliedAt",
       CASE WHEN r."id" IS NULL THEN 'Applied' ELSE 'Reversed' END AS "status",
       CASE WHEN r."id" IS NULL THEN c."amountCents" ELSE 0 END::text AS "netAppliedCents",
       r."createdAt" AS "reversedAt"
     FROM "CommercialInvoiceCredit" c
     JOIN "CommercialInvoice" i ON i."id"=c."invoiceId"
     JOIN "CustomerAccount" ca ON ca."id"=i."customerAccountId"
     LEFT JOIN "CommercialCreditReversal" r ON r."creditId"=c."id"
     WHERE i."customerAccountId"=${customerAccountId}::uuid AND c."id"=${v.id}::uuid
       AND i."issuedAt" IS NOT NULL AND i."status" IN ('ISSUED','VOIDED')
   `;
   return credit ?? null;
 }
 const rows=await tx.$queryRaw<Array<Record<string,unknown>>>`
 SELECT i."invoiceNumber"::text AS "invoiceNumber",ca."displayName" AS "customerName",
 i."currency",p."amountCents"::text AS "paymentCents",p."receivedAt",p."method",
 r."createdAt" AS "reversedAt"
 FROM "CommercialPayment" p JOIN "CommercialInvoice" i ON i."id"=p."invoiceId"
 JOIN "CustomerAccount" ca ON ca."id"=i."customerAccountId"
 LEFT JOIN "CommercialPaymentReversal" r ON r."paymentId"=p."id"
 WHERE i."customerAccountId"=${customerAccountId}::uuid AND p."id"=${v.id}::uuid
 AND i."issuedAt" IS NOT NULL AND i."status" IN ('ISSUED','VOIDED')
 `;
 return rows[0]??null;
}
