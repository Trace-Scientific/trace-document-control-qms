import {describe,expect,it} from "vitest";
import {verifyReconciliationObservation} from "./billing-reconciliation-observation";
import type {BillingReconciliation,ReconciliationCurrencyRow} from "@/lib/billing/client-reconciliation";
const period={start:"2026-01-01",end:"2026-01-31",currency:"USD"},account="10000000-0000-4000-8000-000000000001";
const row:ReconciliationCurrencyRow={currency:"USD",invoiceCount:"2",openingCents:"1000",issuedCents:"0",voidedCents:"0",paymentCents:"-100",paymentReversalCents:"0",creditCents:"0",creditReversalCents:"0",periodChangeCents:"-100",closingCents:"900",laterChangeCents:"100",eventBalanceCents:"1000",currentBalanceCents:"1000",differenceCents:"0",exceptionCount:"2",absoluteDifferenceCents:"200",periodEventCount:"1",lateRecordedCount:"1"};
const data:BillingReconciliation={...period,observedAt:"2026-02-01T12:00:00.000Z",basis:"CURRENTLY_RECORDED_EFFECTIVE_UTC",scope:"page",page:1,hasMore:false,currencies:[row],exceptions:[
  {invoiceId:"one",invoiceNumber:"1",currency:"USD",status:"ISSUED",eventBalanceCents:"600",currentBalanceCents:"500",differenceCents:"100"},
  {invoiceId:"two",invoiceNumber:"2",currency:"USD",status:"ISSUED",eventBalanceCents:"400",currentBalanceCents:"500",differenceCents:"-100"},
]};
describe("reconciliation applied observation",()=>{
  it("accepts offsetting discrepancies as discrepancies and exact staff echo",()=>{
    expect(verifyReconciliationObservation({data},period,1)).toBe(data);
    expect(verifyReconciliationObservation({data,customerAccountId:account},period,1,account)).toBe(data);
    expect(()=>verifyReconciliationObservation({data},period,1,account)).toThrow();
    expect(()=>verifyReconciliationObservation({data,customerAccountId:"other"},period,1,account)).toThrow();
  });
  it.each([
    {...data,start:"2026-01-02"},{...data,currency:"EUR"},{...data,page:2},{...data,scope:"all"},{...data,hasMore:true},
    {...data,currencies:[{...row,lateRecordedCount:"2"}]},
    {...data,currencies:[{...row,periodChangeCents:"-200"}]},
    {...data,currencies:[{...row,closingCents:"1000"}]},
    {...data,currencies:[{...row,laterChangeCents:"0"}]},
    {...data,currencies:[{...row,differenceCents:"10"}]},
    {...data,currencies:[{...row,currency:"EUR"}]},
    {...data,currencies:[{...row,exceptionCount:"1"}]},
    {...data,currencies:[{...row,absoluteDifferenceCents:"0"}]},
    {...data,currencies:[{...row,absoluteDifferenceCents:"201"}]},
    {...data,exceptions:[data.exceptions[0],data.exceptions[0]]},
    {...data,exceptions:[data.exceptions[0],{...data.exceptions[1],currency:"EUR"}]},
    {...data,exceptions:[data.exceptions[0],{...data.exceptions[1],differenceCents:"0"}]},
  ])("rejects wrong scope or internally inconsistent data %#",value=>expect(()=>verifyReconciliationObservation({data:value},period,1)).toThrow());
  it("accepts empty scope without claiming comparison success",()=>expect(verifyReconciliationObservation({data:{...data,currencies:[],exceptions:[]}},period,1).currencies).toEqual([]));
});
