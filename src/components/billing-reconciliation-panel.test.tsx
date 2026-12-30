import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach,beforeEach,expect,it,vi } from "vitest";
import { BillingReconciliationReport,recoverReconciliationPage } from "./billing-reconciliation-panel";
import type { BillingReconciliation,ReconciliationCurrencyRow } from "@/lib/billing/client-reconciliation";
beforeEach(()=>vi.stubGlobal("React",React));afterEach(()=>vi.unstubAllGlobals());
const row:ReconciliationCurrencyRow={currency:"USD",invoiceCount:"2",openingCents:"1000",issuedCents:"0",voidedCents:"0",paymentCents:"-100",paymentReversalCents:"0",creditCents:"0",creditReversalCents:"0",periodChangeCents:"-100",closingCents:"900",laterChangeCents:"100",eventBalanceCents:"1000",currentBalanceCents:"1000",differenceCents:"0",exceptionCount:"2",absoluteDifferenceCents:"200",periodEventCount:"1",lateRecordedCount:"1"};
const data:BillingReconciliation={start:"2026-01-01",end:"2026-01-31",currency:null,observedAt:"2026-02-01T12:00:00.000Z",basis:"CURRENTLY_RECORDED_EFFECTIVE_UTC",scope:"page",page:1,hasMore:false,currencies:[row],exceptions:[]};
it("does not call offsetting differences reconciled, and keeps commercial settlement distinct",()=>{
  const html=renderToStaticMarkup(<BillingReconciliationReport data={data} busy={false} onPage={()=>{}}/>);
  expect(html).toContain("2 invoice-level differences require review");
  expect(html).toContain("does not confirm bank or processor settlement");
  expect(html).toContain("Recorded after period end");expect(html).not.toContain("No invoice-level differences detected");
});
it("renders a scoped empty report without a misleading reconciliation success",()=>{
  const html=renderToStaticMarkup(<BillingReconciliationReport data={{...data,currencies:[]}} busy={false} onPage={()=>{}}/>);
  expect(html).toContain("No issued or previously issued invoices");
  expect(html).not.toContain("No invoice-level differences detected");
});

it("recovers stale pages using exact discrepancy totals, including a fully resolved register",()=>{
  expect(recoverReconciliationPage({...data,page:4,currencies:[{...row,exceptionCount:"201"}]})).toBe(3);
  expect(recoverReconciliationPage({...data,page:2,currencies:[{...row,exceptionCount:"0"}]})).toBe(1);
  expect(recoverReconciliationPage({...data,page:2,currencies:[{...row,exceptionCount:"201"}]})).toBe(2);
  expect(renderToStaticMarkup(<BillingReconciliationReport data={{...data,page:2,currencies:[{...row,exceptionCount:"201"}],hasMore:true}} busy={false} onPage={()=>{}}/>)).toContain("Page 2 of 3");
});
