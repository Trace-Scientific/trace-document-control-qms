import type { StripeFinancialEvidence } from "./stripe-sandbox-financial-evidence";
import type { StripeFinancialEvent } from "./stripe-sandbox-financial-webhook";

// Each receipt was independently signature-verified and durably stored. A
// conflicting reused Event ID may involve a different charge or checkout event;
// expose only a hold flag, never the other tenant's fields.
export type ReviewReceipt=Readonly<{event:StripeFinancialEvent;recordedAt:string;conflict:boolean;integrity:boolean}>;
export type FinancialReviewFlag="RETRY_ANCESTOR_CONFLICT"|"BINDING_CONFLICT"|"EVENT_CONFLICT"|"INTEGRITY_HOLD"|"EVENT_LIMIT"|"NEW_EVENT"|"EVENT_MISMATCH"|"MISSING_EVENT"|"SAME_TIME_CONFLICT"|"STALE_OBSERVATION"|"NO_FINANCIAL_ACTIVITY"|"OBSERVATION_HELD"|"OBSERVATION_PENDING";
export const financialReviewMaxReceipts=500;
export const financialReviewFreshMs=15*60*1000;

/** Signed events are signals for a subsequent authenticated read. Delivery order
 * is not a state machine; compare latest event by provider event creation time,
 * never use event amounts as ledger deltas. Older statuses remain history. */
export function assessStripeFinancialReview(e:StripeFinancialEvidence,receipts:readonly ReviewReceipt[],context:{
  startedAt:string;observedAt:string;now:string;bindingConflict:boolean;truncated:boolean;
}):{status:"MATCHED"|"HELD";flags:FinancialReviewFlag[]}{
  const flags=new Set<FinancialReviewFlag>();
  if(context.bindingConflict)flags.add("BINDING_CONFLICT");
  if(context.truncated||receipts.length>financialReviewMaxReceipts)flags.add("EVENT_LIMIT");
  const started=Date.parse(context.startedAt),observed=Date.parse(context.observedAt),now=Date.parse(context.now);
  if(![started,observed,now].every(Number.isFinite)||observed<started||now<observed||now-observed>=financialReviewFreshMs)flags.add("STALE_OBSERVATION");
  const expected=new Map<string,{amountCents:number;created:number;status:string}>([...e.refunds.map(r=>["REFUND:"+r.id,r] as const),...e.disputes.map(d=>["DISPUTE:"+d.id,d] as const)]);
  if(!expected.size)flags.add("NO_FINANCIAL_ACTIVITY");
  const latest=new Map<string,{time:number;statuses:Set<string>}>();
  for(const receipt of receipts.slice(0,financialReviewMaxReceipts)){
    if(receipt.conflict)flags.add("EVENT_CONFLICT");
    if(!receipt.integrity){flags.add("INTEGRITY_HOLD");continue;}
    const r=receipt.event,t=Date.parse(receipt.recordedAt);
    if(!Number.isFinite(t)||t>=started||r.eventCreated*1000>started)flags.add("NEW_EVENT");
    const key=r.kind+":"+r.objectId,item=expected.get(key);
    if(r.chargeId!==e.chargeId||r.paymentIntentId!==e.paymentIntentId||r.currency!==e.currency||!item
      ||item.amountCents!==r.amountCents||item.created!==r.objectCreated){flags.add("EVENT_MISMATCH");continue;}
    const prior=latest.get(key);
    if(!prior||r.eventCreated>prior.time)latest.set(key,{time:r.eventCreated,statuses:new Set([r.status])});
    else if(r.eventCreated===prior.time)prior.statuses.add(r.status);
  }
  for(const [key,item] of expected){
    const recent=latest.get(key);
    if(!recent)flags.add("MISSING_EVENT");
    else if(recent.statuses.size>1)flags.add("SAME_TIME_CONFLICT");
    else if(!recent.statuses.has(item.status))flags.add("EVENT_MISMATCH");
  }
  return {status:flags.size?"HELD":"MATCHED",flags:[...flags].sort()};
}
