import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {DocumentFilingPanel} from "./document-filing-panel";
import {InvoiceLinkedContract} from "./client-invoice-detail";
import type {SerializedClientContract} from "./client-contract-history";
describe("folder filing and linked invoice contract",()=>{
  beforeEach(()=>vi.stubGlobal("React",React));afterEach(()=>vi.unstubAllGlobals());
  it("opens filing at the exact current folder and does not offer submission before loading and review",()=>{
    const folders=[{id:"technical",name:"Technical",documentCount:4,parentFolderId:null},{id:"analytical",name:"Analytical",documentCount:2,parentFolderId:"technical"}];
    const html=renderToStaticMarkup(<DocumentFilingPanel folders={folders} initialFolderId="analytical" revision={0} busy={false} onPlace={vi.fn()}/>);
    expect(html).toContain('value="analytical" selected=""');
    expect(html).toContain("Technical / Analytical");expect(html).toContain("Loading filing register");
    expect(html).toContain('disabled="">Review placement');expect(html).not.toContain("Confirm filing");
    expect(html).not.toContain("Reason for filing change");
  });
  it("shows only linked recorded contract terms and lazy schedule, not an unrelated current contract",()=>{
    const contract:SerializedClientContract={id:"exact",planName:"Historical laboratory contract",planVersion:2,status:"CANCELLED",termState:"ENDED",
      startsAt:"2025-01-01T00:00:00.000Z",endsAt:"2026-01-01T00:00:00.000Z",activatedAt:null,cadence:"MONTHLY",currency:"USD",baseAmountCents:42000,
      includedFullUsers:10,includedLimitedUsers:2,includedSites:1,storageAllowanceGb:null,contractedModules:[]};
    const html=renderToStaticMarkup(<InvoiceLinkedContract contract={contract}/>);
    expect(html).toContain("Historical laboratory contract");expect(html).toContain("Cancelled");expect(html).toContain("last recorded terms");
    expect(html).toContain("Review this contract");expect(html).toContain("Approved amendments for this contract");expect(html).not.toContain("Loading approved amendments");expect(html).not.toContain("Loading contract schedule");
    expect(renderToStaticMarkup(<InvoiceLinkedContract contract={null}/>)).toBe("");
  });
});
