import { Prisma } from "@prisma/client";
import { z } from "zod";
import { ledgerEvents } from "./client-statement";

export const invoiceActivityPageSize = 50;
export const invoiceActivityExportLimit = 10000;
export const invoiceActivityInput = z.object({
  page: z.string().regex(/^[1-9][0-9]{0,3}$/).transform(Number).pipe(z.number().int().max(1000)).optional(),
  format: z.literal("csv").optional(),
}).strict().refine(value => !value.format || value.page === undefined);
export type InvoiceActivityInput = z.infer<typeof invoiceActivityInput>;
export const invoiceActivityKinds = ["INVOICE_ISSUED","INVOICE_VOIDED","PAYMENT","PAYMENT_REVERSAL","CREDIT","CREDIT_REVERSAL"] as const;
type ActivityKind = typeof invoiceActivityKinds[number];
type Invoice = {id:string;invoiceNumber:string;currency:string;status:"ISSUED"|"VOIDED";currentBalanceCents:string};
type Event = {id:string;invoiceId:string;invoiceNumber:string;currency:string;kind:ActivityKind;effectiveAt:Date;recordedAt:Date;documentId:string|null;amountCents:string;runningBalanceCents:string};
export type InvoiceActivity = {invoice:Invoice;observedAt:string;page:number;pageSize:number;matchingEvents:string;hasMore:boolean;scope:"page"|"all";eventBalanceCents:string;differenceCents:string;events:Event[]};
export class InvoiceActivityExportLimit extends Error {}

export async function readInvoiceActivity(tx:Prisma.TransactionClient,accountId:string,invoiceId:string,input:InvoiceActivityInput):Promise<InvoiceActivity|null>{
  const [invoice]=await tx.$queryRaw<Invoice[]>`
    SELECT i."id",i."invoiceNumber"::text AS "invoiceNumber",i."currency",i."status"::text AS status,
      (CASE WHEN i."status"='ISSUED' THEN commercial_invoice_remaining(i."id") ELSE 0::bigint END)::text AS "currentBalanceCents"
    FROM "CommercialInvoice" i
    WHERE i."customerAccountId"=${accountId}::uuid AND i."id"=${invoiceId}::uuid
      AND i."status" IN ('ISSUED','VOIDED') AND i."issuedAt" IS NOT NULL
  `;
  if(!invoice)return null;
  const source=ledgerEvents(accountId,invoice.currency,true,invoice.id);
  const [summary]=await tx.$queryRaw<{matchingEvents:string;eventBalanceCents:string;observedAt:Date}[]>(Prisma.sql`
    WITH events AS (${source})
    SELECT COUNT(*)::text AS "matchingEvents",COALESCE(SUM(amount),0)::text AS "eventBalanceCents",CURRENT_TIMESTAMP AS "observedAt"
    FROM events
  `);
  const all=input.format==="csv",page=input.page??1,limit=all?invoiceActivityExportLimit:invoiceActivityPageSize,offset=all?0:(page-1)*limit;
  if(all&&BigInt(summary.matchingEvents)>BigInt(limit))throw new InvoiceActivityExportLimit();
  const events=await tx.$queryRaw<Event[]>(Prisma.sql`
    WITH events AS (${source}), ordered AS (
      SELECT id,"invoiceId","invoiceNumber","currency",kind,"effectiveAt","recordedAt","documentId",amount::text AS "amountCents",
        SUM(amount) OVER (ORDER BY "effectiveAt","recordedAt",id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)::text AS "runningBalanceCents"
      FROM events
    )
    SELECT * FROM ordered ORDER BY "effectiveAt","recordedAt",id LIMIT ${limit+1} OFFSET ${offset}
  `);
  if(all&&events.length>limit)throw new InvoiceActivityExportLimit();
  return {invoice,observedAt:summary.observedAt.toISOString(),page,pageSize:invoiceActivityPageSize,matchingEvents:summary.matchingEvents,
    hasMore:events.length>limit,scope:all?"all":"page",eventBalanceCents:summary.eventBalanceCents,
    differenceCents:(BigInt(summary.eventBalanceCents)-BigInt(invoice.currentBalanceCents)).toString(),events:events.slice(0,limit)};
}

export function invoiceActivityCsv(data:InvoiceActivity){
  if(data.scope!=="all"||data.hasMore||BigInt(data.matchingEvents)!==BigInt(data.events.length))throw Error("Complete invoice activity required");
  const {invoice}=data;
  return {
    filename:`trace-qms-invoice-${invoice.invoiceNumber}-activity.csv`,
    rows:[
      ["Trace QMS","Invoice activity (signed cents)"],["Invoice",invoice.invoiceNumber,"Currency",invoice.currency,"Status",invoice.status],
      ["Observed (UTC)",data.observedAt,"Basis","Currently recorded effective-date events"],
      ["Event balance",BigInt(data.eventBalanceCents),"Current ledger balance",BigInt(invoice.currentBalanceCents),"Difference",BigInt(data.differenceCents)],
      ["Effective UTC","Recorded UTC","Event","Amount (cents)","Running balance (cents)"],
      ...data.events.map(event=>[event.effectiveAt,event.recordedAt,event.kind,BigInt(event.amountCents),BigInt(event.runningBalanceCents)]),
    ],metadata:{invoiceId:invoice.id,invoiceNumber:invoice.invoiceNumber,currency:invoice.currency,observedAt:data.observedAt,
      eventCount:data.events.length,basis:"CURRENTLY_RECORDED_EFFECTIVE_UTC",format:"csv"},
  };
}
