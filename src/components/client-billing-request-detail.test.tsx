import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {BillingRequestDetailContent,BillingRequestDetailDialog} from "./client-billing-request-detail";
import {BillingRequestDetailAction,BillingSupportProvider} from "./billing-support-composer";
import type {BillingRequestDetail} from "@/lib/billing/client-support-request-detail";
const id="a8d2e60f-cc0c-4f88-9ceb-b81ac678d120";
const item:BillingRequestDetail={id,category:"BILLING",subject:"Receipt question",description:"Original <synthetic> question.",priority:"NORMAL",status:"CLOSED",
  submittedAt:"2027-01-01T12:00:00.000Z",acknowledgedAt:"2027-01-01T12:15:00.000Z",closedAt:"2027-01-01T13:00:00.000Z",customerResolution:"Response <synthetic>.",
  billingInvoice:{id:"4b6d356a-6c93-4d72-9f52-39e2b72bce53",number:"INV-100"},
  billingTransaction:{kind:"receipt",id:"42afbc27-e119-4060-a549-66af19f894d2"}};
describe("in-place billing request details",()=>{
  beforeEach(()=>vi.stubGlobal("React",React));afterEach(()=>vi.unstubAllGlobals());
  it("renders the original and published response with full reference and lifecycle",()=>{
    const html=renderToStaticMarkup(<BillingRequestDetailContent item={item}/>);
    expect(html).toContain(id);expect(html).toContain("INV-100");expect(html).toContain(item.billingTransaction!.id);
    expect(html).toContain("Original &lt;synthetic&gt; question.");expect(html).toContain("Response &lt;synthetic&gt;.");
    expect(html).toContain("Acknowledged");expect(html).toContain("Closed");expect(html).not.toContain("internal");
  });
  it("does not infer a response or invoice linkage when unavailable",()=>{
    const html=renderToStaticMarkup(<BillingRequestDetailContent item={{...item,status:"OPEN",billingInvoice:undefined,billingTransaction:undefined,customerResolution:null,acknowledgedAt:null,closedAt:null}}/>);
    expect(html).toContain("No customer-facing response");expect(html).not.toContain("INV-100");expect(html).not.toContain("Response &lt;synthetic&gt;");
  });
  it("opens from billing without a Help link and maintains external Help fallback",()=>{
    expect(renderToStaticMarkup(<BillingSupportProvider><BillingRequestDetailAction target={{id}}>Open request</BillingRequestDetailAction></BillingSupportProvider>)).not.toContain("href=");
    expect(renderToStaticMarkup(<BillingRequestDetailAction target={{id}}>Open request</BillingRequestDetailAction>)).toContain("/help?request="+id);
  });
  it("shows only loading state before current observation arrives",()=>{
    const html=renderToStaticMarkup(<BillingRequestDetailDialog target={{id}} onDismiss={vi.fn()} onRefreshed={vi.fn()}/>);
    expect(html).toContain("Loading billing request");expect(html).not.toContain("Original");expect(html).toContain("Return to billing");
  });
});
