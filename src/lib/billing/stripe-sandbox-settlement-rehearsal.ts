import { z } from "zod";
import { hostedSandboxDigest } from "./hosted-payment-postgres-checkout";
import type { StripeFinancialEvidence, StripeFinancialTarget } from "./stripe-sandbox-financial-evidence";

const effectSchema=z.object({key:z.string().regex(/^[0-9a-f]{64}$/),kind:z.enum(["CAPTURE","REFUND","DISPUTE_LOSS"]),amountCents:z.number().int().positive().max(2147483647)}).strict();
export const rehearsalEffects=z.array(effectSchema).max(501);
export type RehearsalEffect=z.infer<typeof effectSchema>;
export type RehearsalTotals={capturedCents:number;refundedCents:number;disputedLossCents:number;netCents:number};
const totals=(effects:readonly RehearsalEffect[]):RehearsalTotals=>{
  const sum=(kind:RehearsalEffect["kind"])=>effects.filter(e=>e.kind===kind).reduce((n,e)=>n+e.amountCents,0);
  const capturedCents=sum("CAPTURE"),refundedCents=sum("REFUND"),disputedLossCents=sum("DISPUTE_LOSS");
  return {capturedCents,refundedCents,disputedLossCents,netCents:capturedCents-refundedCents-disputedLossCents};
};
export type RehearsalPlan={kind:"READY"|"NO_CHANGE";effects:RehearsalEffect[];totals:RehearsalTotals;delta:RehearsalTotals}|{kind:"HELD";reason:"UNRESOLVED_ACTIVITY"|"OVERLAPPING_LOSS"|"UNSAFE_TOTAL"|"PRIOR_EVIDENCE_CHANGED"};

/** Cumulative synthetic journal, not a payout or adjustment to a real ledger.
 * Terminal effects cannot disappear, change amount, or count twice. Pending
 * refunds/disputes and potentially overlapping loss require further review. */
export function planSettlementRehearsal(e:StripeFinancialEvidence,priorValue:unknown=[]):RehearsalPlan{
  if(e.refunds.some(r=>r.status==="pending"||r.status==="requires_action")||e.disputes.some(d=>!["won","lost","warning_closed"].includes(d.status)))return {kind:"HELD",reason:"UNRESOLVED_ACTIVITY"};
  const effect=(kind:RehearsalEffect["kind"],id:string,amountCents:number):RehearsalEffect=>({
    key:hostedSandboxDigest(JSON.stringify(["stripe-sandbox-rehearsal-effect-v1",e.providerAccountId,e.chargeId,kind,id])),kind,amountCents,
  });
  const effects=[effect("CAPTURE",e.chargeId,e.capturedCents),...e.refunds.filter(r=>r.status==="succeeded").map(r=>effect("REFUND",r.id,r.amountCents)),...e.disputes.filter(d=>d.status==="lost").map(d=>effect("DISPUTE_LOSS",d.id,d.amountCents))].sort((a,b)=>a.key.localeCompare(b.key));
  const total=totals(effects);
  if(total.refundedCents&&total.disputedLossCents)return {kind:"HELD",reason:"OVERLAPPING_LOSS"};
  if(!rehearsalEffects.safeParse(effects).success||new Set(effects.map(x=>x.key)).size!==effects.length||total.netCents<0||total.refundedCents!==e.refundedCents||total.capturedCents!==e.amountCents)return {kind:"HELD",reason:"UNSAFE_TOTAL"};
  const prior=rehearsalEffects.safeParse(priorValue);
  if(!prior.success||new Set(prior.data.map(x=>x.key)).size!==prior.data.length||prior.data.some(x=>!effects.some(y=>y.key===x.key&&y.kind===x.kind&&y.amountCents===x.amountCents)))return {kind:"HELD",reason:"PRIOR_EVIDENCE_CHANGED"};
  const delta=totals(effects.filter(x=>!prior.data.some(y=>y.key===x.key)));
  return {kind:effects.length===prior.data.length?"NO_CHANGE":"READY",effects,totals:total,delta};
}
export type CheckoutProofRow={id:bigint;providerEventId:string;requestId:string;boundRequestId:string|null;providerPaymentId:string;amountCents:number;currency:string;status:string;decision:string;eventFingerprint:string;rawBodySha256:string;signedAt:Date;createdAt:Date;conflict:boolean};
export function assessCheckoutProof(target:StripeFinancialTarget,rows:CheckoutProofRow[],startedAt:Date,foreignConflict:boolean){
  const flags=new Set<string>();
  if(foreignConflict)flags.add("CHECKOUT_CONFLICT");
  if(rows.length>500)flags.add("CHECKOUT_EVENT_LIMIT");
  let settled=false;
  for(const r of rows.slice(0,500)){
    if(r.conflict||r.requestId!==target.requestId||r.boundRequestId!==target.requestId||r.providerPaymentId!==target.providerSessionId||r.amountCents!==target.amountCents||r.currency!==target.currency)flags.add("CHECKOUT_CONFLICT");
    if(!/^[0-9a-f]{64}$/.test(r.rawBodySha256)||r.eventFingerprint!==hostedSandboxDigest(JSON.stringify(["settlement-observation-v1","stripe",target.providerAccountId,r.providerPaymentId,r.providerEventId,r.requestId,r.amountCents,r.currency,r.status])))flags.add("CHECKOUT_INTEGRITY");
    if(r.createdAt>=startedAt||r.signedAt>startedAt)flags.add("CHECKOUT_NEW_EVENT");
    if(r.status==="SETTLED"&&r.decision==="MATCHED_FOR_REVIEW")settled=true;
    else if(!((r.status==="PENDING"&&["WAIT","UNCHANGED"].includes(r.decision)&&!settled)||(r.status==="SETTLED"&&r.decision==="UNCHANGED"&&settled)))flags.add("CHECKOUT_CONFLICT");
  }
  if(!settled)flags.add("CHECKOUT_PROOF_MISSING");
  return [...flags].sort();
}
