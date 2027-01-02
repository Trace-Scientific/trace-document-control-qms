import { invoiceDueWindowDays } from "@/lib/billing/client-aging-buckets";
import type { ClientInvoiceHistoryRow } from "@/lib/billing/client-history";
import type { BillingTransactionReference } from "@/lib/platform/help-support-request";
import { z } from "zod";
import { formatReceivablesAmount } from "@/lib/platform/receivables-aging";

const billingSupportSubjects = {
  "invoice-question": "Question about an invoice",
  "payment-instructions": "Request for payment instructions",
  "automatic-payments": "Question about automatic payments",
  "subscription-capacity": "Question about subscription capacity",
  "subscription-renewal": "Question about subscription renewal",
} as const;
export type BillingSupportTopic = keyof typeof billingSupportSubjects;

export function billingInvoiceLink(invoiceId: string) {
  return "/billing?" + new URLSearchParams({ invoice: invoiceId });
}

export function billingTransactionLink(kind: BillingTransactionReference["kind"], id: string) {
  return "/billing?" + new URLSearchParams({ [kind]: id });
}

export function billingTransactionSupportLink(invoiceId: string, transaction: BillingTransactionReference) {
  return "/help?" + new URLSearchParams({ context: "billing", tab: "support",
    topic: "invoice-question", invoice: invoiceId, transactionKind: transaction.kind, transaction: transaction.id });
}

export function parseTransactionSupportReference(params: URLSearchParams): BillingTransactionReference | "invalid" | null {
  const ids = params.getAll("transaction"), kinds = params.getAll("transactionKind"), invoices = params.getAll("invoice");
  if (!ids.length && !kinds.length) return null;
  if (ids.length !== 1 || kinds.length !== 1 || invoices.length !== 1 ||
      !z.uuid().safeParse(invoices[0]).success || !z.uuid().safeParse(ids[0]).success ||
      (kinds[0] !== "receipt" && kinds[0] !== "credit")) return "invalid";
  return { kind: kinds[0], id: ids[0].toLowerCase() };
}

export function billingSupportHistoryLink(invoiceId: string) {
  return "/help?" + new URLSearchParams({ context: "billing", tab: "history", invoice: invoiceId });
}

export function billingSupportLink(topic: BillingSupportTopic, invoiceId?: string) {
  return "/help?" + new URLSearchParams({
    context: "billing", tab: "support", topic, ...(invoiceId ? { invoice: invoiceId } : {}),
  });
}

export function billingSupportSubject(topic: string | null, invoiceId: string | null) {
  if (!topic || !Object.hasOwn(billingSupportSubjects, topic) || (topic === "invoice-question" && !invoiceId)) return "";
  return billingSupportSubjects[topic as BillingSupportTopic];
}

export type ClientInvoicePaymentSnapshot = Pick<ClientInvoiceHistoryRow, "invoiceNumber" | "currency" | "remainingCents" | "status"> & {
  dueAt: string;
};

export function invoicePaymentReference(invoice: ClientInvoicePaymentSnapshot) {
  if (invoice.status !== "ISSUED" || !/^[0-9]+$/.test(invoice.remainingCents) || BigInt(invoice.remainingCents) === 0n) return null;
  const balance = `${invoice.currency} ${formatReceivablesAmount(invoice.remainingCents)}`;
  const due = date(invoice.dueAt);
  return {
    balance,
    due,
    text: `Invoice: ${invoice.invoiceNumber}\nBalance due: ${balance}\nDue date (UTC): ${due}`,
  };
}

export const invoiceStatuses = [
  ["OPEN", "Open"], ["PARTIAL", "Partially settled"], ["PAID", "Paid"], ["OVERDUE", "Overdue"],
  ["CREDITED", "Credited"], ["SETTLED", "Settled"], ["NO_BALANCE", "No balance"], ["VOIDED", "Voided"],
] as const;
export function money(cents:string|number|undefined,currency:string){if(cents===undefined)return "—";try{return new Intl.NumberFormat(undefined,{style:"currency",currency}).format(Number(cents)/100);}catch{return currency+" "+cents+" cents";}}
export function date(value?:string|null){return value?value.slice(0,10):"—";}

export function upcomingInvoiceDates(now = new Date()) {
  const end = new Date(now);
  end.setUTCDate(now.getUTCDate() + invoiceDueWindowDays - 1);
  return { start: now.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

// Use integer totals from the same repeatable-read billing history observation.
// Only the UI's bounded page number is converted to a Number.
export function billingHistoryPageCount(matchingRows:string,pageSize:number):number {
  const count=BigInt(matchingRows),size=BigInt(pageSize);
  const pages=count<=0n?1n:(count+size-1n)/size;
  return Number(pages>10000n?10000n:pages);
}

// Reuse exact counts from the selected worklist snapshot, honoring its API maximum.
export function boundedBillingPageCount(total:number,pageSize:number,maxPage:number){
  return Math.max(1,Math.min(maxPage,Math.ceil(total/pageSize)));
}
export function recoverBoundedBillingPage(page:number,total:number,pageSize:number,maxPage:number){
  return Math.min(page,boundedBillingPageCount(total,pageSize,maxPage));
}

// Statements retain the existing 100-page, 10,000-transaction viewing bound.
export function billingStatementPageCount(matchingRows:string,pageSize:number){
  return Math.min(100,billingHistoryPageCount(matchingRows,pageSize));
}
export function recoverStatementPage(page:number,matchingRows:string,pageSize:number,rowsOnPage:number){
  const last=billingStatementPageCount(matchingRows,pageSize);
  return rowsOnPage===0&&page>last?last:page;
}
