import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {afterEach,beforeEach,describe,it,expect,vi} from "vitest";
import {ContractHistoryRecord} from "./client-contract-history";
const record={id:"contract",planName:"Synthetic <Plan>",planVersion:2,status:"CANCELLED",termState:"ENDED" as const,startsAt:"2026-01-01T00:00:00Z",endsAt:"2027-01-01T00:00:00Z",
  activatedAt:null,cadence:"MONTHLY",currency:"USD",baseAmountCents:50000,includedFullUsers:10,includedLimitedUsers:0,includedSites:1,storageAllowanceGb:null,
  contractedModules:[{key:"quality",name:"Quality module"}]};
describe("customer subscription contract details",()=>{
  beforeEach(()=>vi.stubGlobal("React",React));afterEach(()=>vi.unstubAllGlobals());
  it("shows recorded status, term, explicit last-recorded terms and exact financial-history action",()=>{
    const html=renderToStaticMarkup(<ContractHistoryRecord record={record} onOpenInvoices={vi.fn()} onOpenActivity={vi.fn()}/>);
    expect(html).toContain("Synthetic &lt;Plan&gt;");expect(html).toContain("Ended term");expect(html).toContain("Last recorded base price");
    expect(html).toContain("Recorded plan modules");expect(html).toContain("Quality module");
    expect(html).toContain("View financial history for this contract");
    expect(html).toContain("Review billing schedule and approved amendments");
  });
  it("preserves unknown allowance and activation values without claiming current access",()=>{
    const html=renderToStaticMarkup(<ContractHistoryRecord record={{...record,endsAt:null,currency:null,baseAmountCents:null}}/>);
    expect(html).toContain("Open-ended");expect(html).toContain("Not recorded");expect(html).not.toContain("View financial history");
  });
});
