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
    fields: [...["customerName", "invoiceNumber", "currency", "paymentCents", "receivedAt", "method", "reversedAt"].map(key => [key, key]),
      ["Payment receipt ID", "paymentId"], ["Status", "status"], ["Net applied payment (cents)", "netAppliedCents"]],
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
 const settlement = await readClientSettlementDetail(tx, customerAccountId, { kind: v.kind, id: v.id }, invoiceId);
 if (!settlement) return null;
 const common = { customerName: settlement.customerName, invoiceNumber: settlement.invoiceNumber,
   currency: settlement.currency, reversedAt: settlement.reversedAt, netAppliedCents: settlement.netAmountCents };
 return settlement.kind === "credit" ? { ...common, creditId: settlement.id, creditCents: settlement.amountCents,
   appliedAt: settlement.transactionAt, status: settlement.reversedAt ? "Reversed" : "Applied" }
   : { ...common, paymentId: settlement.id, paymentCents: settlement.amountCents, receivedAt: settlement.transactionAt,
     method: settlement.method, status: settlement.reversedAt ? "Reversed" : "Recorded" };
}

export const settlementDetailInput = z.object({
 kind: z.enum(["receipt", "credit"]),
 id: z.string().uuid(),
}).strict();

export type ClientSettlementDetail = {
 kind: z.infer<typeof settlementDetailInput>["kind"];
 id: string;
 invoiceId: string;
 invoiceNumber: string;
 customerName: string;
 currency: string;
 amountCents: string;
 netAmountCents: string;
 transactionAt: Date;
 recordedAt: Date;
 method: string | null;
 reversedAt: Date | null;
};

/** One customer-visible projection for exact transaction reviews and current document copies.
 * Never expose bank/provider references, internal reasons, or reviewer identities.
 */
export async function readClientSettlementDetail(
 tx: Prisma.TransactionClient, customerAccountId: string, input: z.infer<typeof settlementDetailInput>, invoiceId?: string,
): Promise<ClientSettlementDetail | null> {
 const v = settlementDetailInput.parse(input);
 const payment = v.kind === "receipt";
 const [row] = await tx.$queryRaw<Omit<ClientSettlementDetail, "kind">[]>(Prisma.sql`
   SELECT t."id", i."id" AS "invoiceId", i."invoiceNumber"::text AS "invoiceNumber",
     ca."displayName" AS "customerName", i."currency", t."amountCents"::text AS "amountCents",
     (CASE WHEN r."id" IS NULL THEN t."amountCents" ELSE 0 END)::text AS "netAmountCents",
     ${payment ? Prisma.sql`t."receivedAt"` : Prisma.sql`t."createdAt"`} AS "transactionAt",
     t."createdAt" AS "recordedAt", ${payment ? Prisma.sql`t."method"` : Prisma.sql`NULL::text`} AS "method",
     r."createdAt" AS "reversedAt"
   FROM ${payment ? Prisma.sql`"CommercialPayment"` : Prisma.sql`"CommercialInvoiceCredit"`} t
   JOIN "CommercialInvoice" i ON i."id"=t."invoiceId"
   JOIN "CustomerAccount" ca ON ca."id"=i."customerAccountId"
   LEFT JOIN ${payment ? Prisma.sql`"CommercialPaymentReversal" r ON r."paymentId"=t."id"`
     : Prisma.sql`"CommercialCreditReversal" r ON r."creditId"=t."id"`}
   WHERE i."customerAccountId"=${customerAccountId}::uuid AND t."id"=${v.id}::uuid
     AND i."issuedAt" IS NOT NULL AND i."status" IN ('ISSUED','VOIDED')
     ${invoiceId ? Prisma.sql`AND i."id"=${invoiceId}::uuid` : Prisma.empty}
 `);
 return row ? { ...row, kind: v.kind } : null;
}
