/** A conservative, non-executable commercial posting projection. Sandbox
 * evidence can never be converted into a commercial payment command here.
 * No provider identifiers, payment references, accounting IDs or receipt dates. */
export function planSandboxCommercialHandoff(input:{
  currency:string;remainingCents:number;capturedCents:number;refundedCents:number;disputedLossCents:number;netCents:number;accountingClear:boolean;
}){
  const base={mode:"SANDBOX" as const,executable:false as const,commercialLedgerChanged:false as const,currency:input.currency};
  const hold=(reason:string)=>({...base,kind:"HELD" as const,reason});
  if(input.currency!=="USD"||![input.remainingCents,input.capturedCents,input.refundedCents,input.disputedLossCents,input.netCents].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=2147483647)
    ||input.remainingCents<=0||input.capturedCents!==input.remainingCents||input.netCents!==input.capturedCents-input.refundedCents-input.disputedLossCents)return hold("INVALID_OR_CHANGED_TOTALS");
  // Do not net refunds/disputes into a new invoice payment, silently reverse a
  // payment, or apply an accounting credit. Those need separate corrections.
  if(input.refundedCents||input.disputedLossCents)return hold("REFUND_OR_DISPUTE_CORRECTION_REQUIRED");
  if(!input.accountingClear)return hold("COMMERCIAL_OR_ACCOUNTING_REVIEW_REQUIRED");
  return {...base,kind:"PROJECTION_ONLY" as const,commercialBalanceCents:input.remainingCents,projectedPaymentCents:input.capturedCents,
    hypotheticalBalanceCents:0,reason:"LIVE_PAYMENT_EXECUTION_DISABLED" as const};
}
