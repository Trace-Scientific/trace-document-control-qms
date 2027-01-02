import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {BillingSupportAction,BillingSupportDialog,BillingSupportProvider,billingSupportTargetLink,billingSupportTargetSubject,type BillingSupportTarget} from "./billing-support-composer";
const invoice={id:"4b6d356a-6c93-4d72-9f52-39e2b72bce53",number:"INV-100"};
const target:BillingSupportTarget={invoice,transaction:{kind:"receipt",id:"42afbc27-e119-4060-a549-66af19f894d2"}};
describe("unified billing request entry",()=>{
  beforeEach(()=>vi.stubGlobal("React",React));afterEach(()=>vi.unstubAllGlobals());
  it("uses the in-place entry inside billing, not an external Help navigation",()=>{
    const html=renderToStaticMarkup(<BillingSupportProvider><BillingSupportAction target={target}>Ask about receipt</BillingSupportAction></BillingSupportProvider>);
    expect(html).toContain('type="button"');expect(html).toContain("Ask about receipt");expect(html).not.toContain("href=");
  });
  it("preserves exact fallback navigation outside billing",()=>{
    const url=new URL(billingSupportTargetLink(target),"https://example.invalid");
    expect(url.pathname).toBe("/help");expect(url.searchParams.get("invoice")).toBe(invoice.id);
    expect(url.searchParams.get("transaction")).toBe(target.transaction!.id);expect(url.searchParams.get("transactionKind")).toBe("receipt");
    expect(renderToStaticMarkup(<BillingSupportAction target={target}>Ask about receipt</BillingSupportAction>)).toContain("href=");
  });
  it("does not offer transaction intake without an invoice",()=>{
    expect(renderToStaticMarkup(<BillingSupportAction target={{transaction:target.transaction}}>Ask about receipt</BillingSupportAction>)).toBe("");
  });
  it("shows exact receipt context, meaningful subject and safe intake warning",()=>{
    const html=renderToStaticMarkup(<BillingSupportDialog target={target} onDismiss={vi.fn()} onConfirmed={vi.fn()}/>);
    expect(html).toContain("Invoice INV-100");expect(html).toContain(target.transaction!.id);
    expect(html).toContain("Question about a payment receipt");expect(html).toContain("card or bank details");
    expect(html).toContain("Submit billing request");expect(html).not.toContain("Pay now");
    expect(billingSupportTargetSubject({...target,transaction:{kind:"credit",id:target.transaction!.id}})).toBe("Question about a credit memo");
  });
});
