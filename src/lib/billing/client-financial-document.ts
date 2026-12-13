import { Prisma } from "@prisma/client";
import { z } from "zod";

export const documentInput=z.object({
 kind:z.enum(["invoice","receipt","credit"]),
 id:z.string().uuid()
}).strict();

const documentTemplates = {
  invoice: {
    title: "Invoice", filename: "trace-qms-invoice.csv",
    fields: ["customerName", "invoiceNumber", "currency", "invoiceCents", "status", "issuedAt", "dueAt",
      "voidedAt", "periodStartsAt", "periodEndsAt", "outstandingCents"].map(key => [key, key]),
  },
  receipt: {
    title: "Payment receipt", filename: "trace-qms-receipt.csv",
    fields: ["customerName", "invoiceNumber", "currency", "paymentCents", "receivedAt", "method", "reversedAt"].map(key => [key, key]),
  },
  credit: {
    title: "Credit memo", filename: "trace-qms-credit-memo.csv",
    fields: [
      ["Customer", "customerName"], ["Invoice", "invoiceNumber"], ["Credit memo ID", "creditId"],
      ["Currency", "currency"], ["Original credit (cents)", "creditCents"], ["Status", "status"],
      ["Net applied credit (cents)", "netAppliedCents"], ["Applied at (UTC)", "appliedAt"], ["Reversed at (UTC)", "reversedAt"],
    ],
  },
};

export function formatFinancialDocument(kind: z.infer<typeof documentInput>["kind"], data: Record<string, unknown>) {
 const { title, filename, fields } = documentTemplates[kind];
 return { filename, rows: [["Trace QMS", title], ["Field", "Value"], ...fields.map(([label, key]) => [label, data[key]])] };
}

export async function readClientFinancialDocument(
 tx: Prisma.TransactionClient, customerAccountId: string, input: z.infer<typeof documentInput>, invoiceId?: string,
) {
 const v = documentInput.parse(input);
 const invoiceScope = invoiceId ? Prisma.sql`AND i."id"=${invoiceId}::uuid` : Prisma.empty;
 if(v.kind==="invoice"){
 const rows=await tx.$queryRaw<Array<Record<string,unknown>>>`
 SELECT i."invoiceNumber"::text AS "invoiceNumber",ca."displayName" AS "customerName",
 i."currency",i."baseAmountCents"::text AS "invoiceCents",i."status",
 i."issuedAt",i."dueAt",i."voidedAt",i."periodStartsAt",i."periodEndsAt",
 CASE WHEN i."status"='VOIDED' THEN '0' ELSE commercial_invoice_remaining(i."id")::text END AS "outstandingCents"
 FROM "CommercialInvoice" i JOIN "CustomerAccount" ca ON ca."id"=i."customerAccountId"
 WHERE i."customerAccountId"=${customerAccountId}::uuid AND i."id"=${v.id}::uuid
 AND i."issuedAt" IS NOT NULL AND i."status" IN ('ISSUED','VOIDED') ${invoiceScope}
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
       AND i."issuedAt" IS NOT NULL AND i."status" IN ('ISSUED','VOIDED') ${invoiceScope}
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
 AND i."issuedAt" IS NOT NULL AND i."status" IN ('ISSUED','VOIDED') ${invoiceScope}
 `;
 return rows[0]??null;
}
