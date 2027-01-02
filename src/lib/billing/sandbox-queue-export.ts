import { financialCsv } from "./financial-download";

type Page = { offset: number; hasMore: boolean };
type PaymentRow = {
  requestId: string; invoiceNumber: string; amountCents: number; currency: string; startedAt: string;
  status: string; observedAt: string | null; reviewDecision: string | null;
  exception: { status: string; assignment: { dueAt: string } | null } | null;
  reconciliation?: { kind: string; reason: string | null; reopened: boolean; canClose: boolean };
};
type AutopayRow = {
  invoiceNumber: string; amountCents: number | null; dueAt: string | null; status: string;
  schedule: { outcome: string | null; outcomeAt: string | null } | null;
  notice: { kind: string | null; recorded: boolean } | null;
  failure: { invoiceState: string; revision: string; prior: { createdAt: string } | null; canReview: boolean } | null;
};
function preamble(name: string, page: Page, observedAt: string, invoiceId?: string) {
  return [
    ["Trace QMS", name, "SANDBOX ONLY — no commercial payment, receipt or settlement"],
    ["Observed (UTC)", observedAt, "Scope", "Current page only", "Offset", page.offset, "More pages", page.hasMore ? "Yes" : "No"],
    ["Invoice focus", invoiceId ?? "All authorized invoices"],
  ];
}
export function formatSandboxPaymentQueue(page: Page & { rows: readonly PaymentRow[] }, observedAt: string, invoiceId?: string) {
  return financialCsv([
    ...preamble("Synthetic payment operations queue",page,observedAt,invoiceId),
    ["Invoice","Internal sandbox case","Reserved synthetic cents","Currency","Reservation started (UTC)","Evidence status","Last observation (UTC)","Review decision","Exception status","Exception due (UTC)","Reconciliation state","Hold reason","Historical closeout reopened"],
    ...page.rows.map(r=>[r.invoiceNumber,r.requestId,r.amountCents,r.currency,r.startedAt,r.status,r.observedAt,r.reviewDecision,r.exception?.status,r.exception?.assignment?.dueAt,r.reconciliation?.kind,r.reconciliation?.reason,r.reconciliation?.reopened ? "Yes" : "No"]),
  ]);
}
export function formatSandboxAutopayQueue(page: Page & { rows: readonly AutopayRow[] }, observedAt: string, filter: string, invoiceId?: string) {
  return financialCsv([
    ...preamble("Synthetic autopay rehearsal queue",page,observedAt,invoiceId),
    ["Queue filter",filter],
    ["Invoice","Synthetic or eligible amount (USD cents)","Due (UTC)","Rehearsal status","Recorded simulated outcome","Outcome recorded (UTC)","Current unsent notice kind","Current preview recorded","Failed follow-up invoice state","Current revision acknowledged (UTC)","Independent review available"],
    ...page.rows.map(r=>[r.invoiceNumber,r.amountCents,r.dueAt,r.status,r.schedule?.outcome,r.schedule?.outcomeAt,r.notice?.kind,r.notice?.kind ? (r.notice.recorded?"Yes":"No") : "",r.failure?.invoiceState,r.failure?.prior?.createdAt,r.failure ? (r.failure.canReview?"Yes":"No") : ""]),
  ]);
}
