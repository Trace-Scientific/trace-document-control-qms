import { rehearsalEffects, type RehearsalEffect, type RehearsalTotals } from "./stripe-sandbox-settlement-rehearsal";

const total=(effects:readonly RehearsalEffect[]):RehearsalTotals=>{
  const sum=(kind:RehearsalEffect["kind"])=>effects.filter(e=>e.kind===kind).reduce((n,e)=>n+e.amountCents,0);
  const capturedCents=sum("CAPTURE"),refundedCents=sum("REFUND"),disputedLossCents=sum("DISPUTE_LOSS");
  return {capturedCents,refundedCents,disputedLossCents,netCents:capturedCents-refundedCents-disputedLossCents};
};
const same=(a:RehearsalTotals,b:RehearsalTotals)=>a.capturedCents===b.capturedCents&&a.refundedCents===b.refundedCents&&a.disputedLossCents===b.disputedLossCents&&a.netCents===b.netCents;

/** Cumulative confirmed effect sets produce an immutable incremental synthetic
 * posting. It adjusts only the shadow invoice, never the commercial ledger. */
export function planSandboxLedgerPosting(originalCents:number,confirmedValue:unknown,confirmedTotals:RehearsalTotals,priorValue:unknown=[],priorTotals?:RehearsalTotals){
  const current=rehearsalEffects.safeParse(confirmedValue),prior=rehearsalEffects.safeParse(priorValue);
  if(!current.success||!prior.success||!Number.isSafeInteger(originalCents)||originalCents<=0||originalCents>2147483647)return {kind:"HELD",reason:"INVALID_EFFECTS"} as const;
  const unique=(rows:RehearsalEffect[])=>rows.length===new Set(rows.map(e=>e.key)).size;
  const t=total(current.data),p=total(prior.data);
  if(!unique(current.data)||!unique(prior.data)||current.data.filter(e=>e.kind==="CAPTURE").length!==1||t.capturedCents!==originalCents||
    t.netCents<0||t.netCents>originalCents||(t.refundedCents>0&&t.disputedLossCents>0)||!same(t,confirmedTotals)||
    (priorTotals?!same(p,priorTotals):prior.data.length!==0))return {kind:"HELD",reason:"INVALID_TOTALS"} as const;
  if(prior.data.some(e=>!current.data.some(c=>c.key===e.key&&c.kind===e.kind&&c.amountCents===e.amountCents)))return {kind:"HELD",reason:"POSTED_EFFECT_CHANGED"} as const;
  const effects=current.data.filter(e=>!prior.data.some(p=>p.key===e.key));
  return {kind:effects.length?"READY" as const:"NO_CHANGE" as const,totals:t,delta:total(effects),effects,
    balanceBeforeCents:originalCents-p.netCents,balanceAfterCents:originalCents-t.netCents};
}
export function formatSandboxLedgerReceipt(value:{mode:"SANDBOX";invoiceNumber:string;currency:string;receipt:{
  receiptNumber:string;createdAt:string;originalCents:number;deltaCapturedCents:number;deltaRefundedCents:number;deltaDisputedLossCents:number;balanceBeforeCents:number;balanceAfterCents:number;netCents:number;
}}){
  const r=value.receipt,money=(cents:number)=>new Intl.NumberFormat("en-US",{style:"currency",currency:value.currency}).format(cents/100);
  const invoice=value.invoiceNumber.replace(/[\x00-\x1f\x7f]/g," ").slice(0,200);
  return ["TRACE SCIENTIFIC QMS — SANDBOX RECEIPT","SYNTHETIC ONLY — NOT PROOF OF PAYMENT; NO COMMERCIAL LEDGER CHANGE",
    "Receipt: "+r.receiptNumber,"Invoice reference: "+invoice,"Recorded (UTC): "+r.createdAt,"Currency: "+value.currency,
    "Original reserved amount: "+money(r.originalCents),"Prior shadow balance: "+money(r.balanceBeforeCents),
    "Synthetic capture this posting: "+money(r.deltaCapturedCents),"Synthetic refunds this posting: "+money(r.deltaRefundedCents),
    "Synthetic dispute losses this posting: "+money(r.deltaDisputedLossCents),"Cumulative synthetic net: "+money(r.netCents),
    "Remaining shadow balance: "+money(r.balanceAfterCents),"","No money was collected, returned, or transferred by this receipt."].join("\n")+"\n";
}
