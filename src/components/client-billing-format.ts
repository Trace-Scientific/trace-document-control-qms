import { invoiceDueWindowDays } from "@/lib/billing/client-aging-buckets";

const billingSupportSubjects = {
  "invoice-question": "Question about an invoice",
  "payment-instructions": "Request for payment instructions",
} as const;
type BillingSupportTopic = keyof typeof billingSupportSubjects;

export function billingSupportLink(topic: BillingSupportTopic, invoiceId?: string) {
  return "/help?" + new URLSearchParams({
    context: "billing", tab: "support", topic, ...(invoiceId ? { invoice: invoiceId } : {}),
  });
}

export function billingSupportSubject(topic: string | null, invoiceId: string | null) {
  if (topic === "invoice-question" && invoiceId) return billingSupportSubjects[topic];
  if (topic === "payment-instructions") return billingSupportSubjects[topic];
  return "";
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
