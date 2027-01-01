import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {afterEach,beforeEach,describe,it,expect,vi} from "vitest";
import {ClientContractSchedule,ContractScheduleTable,validateContractScheduleObservation} from "./client-contract-schedule";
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
  it("marks the current invoice and links other issued invoices using exact authorized destinations",()=>{
    const html=renderToStaticMarkup(<ContractScheduleTable rows={[{...row,issuedInvoices:[...row.issuedInvoices,{...row.issuedInvoices[0],id:"other",invoiceNumber:"4567"}]}]} contract={contract} currentInvoiceId="issued"/>);
    expect(html).toContain("Invoice 1234 (current invoice)");expect(html).toContain('href="/billing?invoice=other"');expect(html).toContain('target="_blank"');
    expect(html).not.toContain('href="/billing?invoice=issued"');
  });
  it("rejects a stale or invalid contract schedule observation",()=>{
    const data={contract:{id:contract.id},page:1,pageSize:25,rows:[row],total:1,periodCount:1,hasMore:false,observedAt:"2026-12-31T00:00:00Z"};
    expect(validateContractScheduleObservation(data,contract.id,1)).toEqual(data);
    for(const invalid of [{...data,contract:{id:"wrong"}},{...data,page:2},{...data,periodCount:0},{...data,pageSize:0},{...data,total:-1},{...data,observedAt:"invalid"}])
      expect(()=>validateContractScheduleObservation(invalid,contract.id,1)).toThrow("does not match");
  });
});
