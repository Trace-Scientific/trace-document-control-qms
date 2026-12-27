import {expect,it} from "vitest";
import {planSandboxCommercialHandoff} from "./stripe-sandbox-commercial-handoff";
const base={currency:"USD",remainingCents:1200,capturedCents:1200,refundedCents:0,disputedLossCents:0,netCents:1200,accountingClear:true};
it("projects exact capture without enabling any commercial ledger operation",()=>{
  expect(planSandboxCommercialHandoff(base)).toEqual({mode:"SANDBOX",executable:false,commercialLedgerChanged:false,currency:"USD",kind:"PROJECTION_ONLY",commercialBalanceCents:1200,projectedPaymentCents:1200,hypotheticalBalanceCents:0,reason:"LIVE_PAYMENT_EXECUTION_DISABLED"});
});
it("holds accounting conflicts, refund or lost dispute corrections, mismatched and invalid amounts",()=>{
  for(const [overrides,reason] of [
    [{accountingClear:false},"COMMERCIAL_OR_ACCOUNTING_REVIEW_REQUIRED"],
    [{refundedCents:100,netCents:1100},"REFUND_OR_DISPUTE_CORRECTION_REQUIRED"],
    [{disputedLossCents:100,netCents:1100},"REFUND_OR_DISPUTE_CORRECTION_REQUIRED"],
    [{remainingCents:1000},"INVALID_OR_CHANGED_TOTALS"],
    [{currency:"EUR"},"INVALID_OR_CHANGED_TOTALS"],
    [{netCents:NaN},"INVALID_OR_CHANGED_TOTALS"],
    [{capturedCents:-1},"INVALID_OR_CHANGED_TOTALS"]
  ] as const)expect(planSandboxCommercialHandoff({...base,...overrides})).toMatchObject({kind:"HELD",reason,executable:false,commercialLedgerChanged:false});
});
