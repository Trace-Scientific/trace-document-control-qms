import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {BillingSupportProvider} from "./billing-support-composer";
import {BillingRequestsTable,ClientBillingRequestsPanel} from "./client-billing-requests";
const item={id:"request-id",subject:"Synthetic question",category:"BILLING" as const,priority:"NORMAL" as const,status:"CLOSED" as const,
  submittedAt:"2026-12-31T12:00:00Z",acknowledgedAt:null,closedAt:"2026-12-31T13:00:00Z",customerResolution:"Published response <example>",
  billingInvoice:{id:"invoice-id",number:"INV-100"}};
describe("billing request navigation",()=>{
  beforeEach(()=>vi.stubGlobal("React",React));afterEach(()=>vi.unstubAllGlobals());
  it("shows requester-visible status, published response and exact request/invoice navigation",()=>{
    const html=renderToStaticMarkup(<BillingRequestsTable items={[item]} onOpenInvoice={vi.fn()}/>);
    expect(html).toContain("Synthetic question");expect(html).toContain("Closed");expect(html).toContain("View published response");
    expect(html).toContain("Published response &lt;example&gt;");expect(html).toContain("/help?request=request-id");expect(html).toContain("INV-100");
  });
  it("uses one current detail view instead of duplicating the response in the billing table",()=>{
    const html=renderToStaticMarkup(<BillingSupportProvider><BillingRequestsTable items={[item]} onOpenInvoice={vi.fn()}/></BillingSupportProvider>);
    expect(html).toContain("Response available");expect(html).toContain("Open request");expect(html).not.toContain("View published response");
    expect(html).not.toContain("Published response &lt;example&gt;");expect(html).not.toContain("/help?request=");
  });
  it("does not display a financial reference without invoice authority or repeat the scoped invoice action",()=>{
    expect(renderToStaticMarkup(<BillingRequestsTable items={[item]}/>)).not.toContain("INV-100");
    expect(renderToStaticMarkup(<BillingRequestsTable items={[item]} invoiceScoped onOpenInvoice={vi.fn()}/>)).not.toContain("INV-100");
  });
  it("opens a specific transaction only in an authorized billing view, even within an invoice scope",()=>{
    const linked={...item,billingTransaction:{kind:"receipt" as const,id:"payment-id"}};
    expect(renderToStaticMarkup(<BillingRequestsTable items={[linked]} onOpenInvoice={vi.fn()}/>)).toContain("/billing?receipt=payment-id");
    expect(renderToStaticMarkup(<BillingRequestsTable items={[linked]} invoiceScoped/>)).toContain("Open linked payment receipt");
    expect(renderToStaticMarkup(<BillingRequestsTable items={[linked]}/>)).not.toContain("payment-id");
  });
  it("keeps transaction navigation in the billing workspace and omits self-links in exact history",()=>{
    const linked={...item,billingTransaction:{kind:"credit" as const,id:"credit-id"}};
    const focused=renderToStaticMarkup(<BillingRequestsTable items={[linked]} onOpenInvoice={vi.fn()} onOpenSettlement={vi.fn()}/>);
    expect(focused).toContain("Open linked credit memo</button>");expect(focused).not.toContain("/billing?credit=");
    expect(renderToStaticMarkup(<BillingRequestsTable items={[linked]} invoiceScoped transactionScoped/>)).not.toContain("Open linked credit memo");
    const panel=renderToStaticMarkup(<ClientBillingRequestsPanel invoiceId="invoice" transaction={{kind:"credit",id:"credit-id"}} canReadInvoices showNewRequest={false}/>);
    expect(panel).toContain("Requests for this credit memo");expect(panel).not.toContain("New billing request");
  });
  it("uses the existing Help Center to submit and does not offer an unverified invoice submission",()=>{
    const general=renderToStaticMarkup(<ClientBillingRequestsPanel canReadInvoices={false}/>);
    expect(general).toContain("New billing request");expect(general).toContain("/help?context=billing&amp;tab=support");
    expect(general).not.toContain("Subject, request reference or invoice");
    expect(general).toContain("Submitted from (UTC)");expect(general).toContain("Submitted through (UTC)");expect(general).toContain("Apply search and dates");
    const scoped=renderToStaticMarkup(<ClientBillingRequestsPanel invoiceId="invoice" canReadInvoices/>);
    expect(scoped).not.toContain("New billing request");expect(scoped).toContain("Requests for this invoice");
  });
});
