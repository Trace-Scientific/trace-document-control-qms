import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {afterEach,beforeEach,describe,it,expect,vi} from "vitest";
import {ClientContractSchedule,ContractScheduleTable} from "./client-contract-schedule";
import type {ClientSchedulePeriod} from "@/lib/billing/client-contract-schedule";
const contract={id:"contract",label:"Synthetic contract"};
const row:ClientSchedulePeriod={startsAt:"2026-01-01T00:00:00.000Z",endsAt:"2026-02-01T00:00:00.000Z",scheduledAt:"2026-01-01T00:00:00.000Z",
  currency:"USD",termState:"ENDED",calculatedBaseAmountCents:50000,pricingStatus:"CALCULATED",
  issuedInvoices:[{id:"issued",invoiceNumber:"1234",status:"VOIDED",coverage:"OVERLAPS",startsAt:"2026-01-15T00:00:00.000Z",endsAt:"2026-02-15T00:00:00.000Z"}]};
describe("contract schedule presentation",()=>{
  beforeEach(()=>vi.stubGlobal("React",React));afterEach(()=>vi.unstubAllGlobals());
  it("shows exact issued invoice navigation and overlap, but no payment or drafting controls",()=>{
    const html=renderToStaticMarkup(<ContractScheduleTable rows={[row]} contract={contract} onOpenInvoice={vi.fn()}/>);
    expect(html).toContain("Invoice 1234");expect(html).toContain("Voided after issue");expect(html).toContain("Overlaps:");expect(html).toContain("$500.00");
    expect(html).not.toMatch(/Draft invoice|Pay now|Charge card/);
  });
  it("uses review-required and no issued invoice rather than an unconfirmed balance",()=>{
    const html=renderToStaticMarkup(<ContractScheduleTable rows={[{...row,calculatedBaseAmountCents:null,pricingStatus:"REVIEW_REQUIRED",issuedInvoices:[]}]} contract={contract}/>);
    expect(html).toContain("Requires review");expect(html).toContain("No issued invoice recorded");
    expect(renderToStaticMarkup(<ClientContractSchedule contract={contract}/>)).toContain("not invoices, payment due dates, charge commitments");
  });
});
