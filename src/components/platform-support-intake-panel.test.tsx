import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InvoiceScopedBillingSupport, PlatformSupportIntakePanel, billingSupportLastPage, recoverBillingSupportPage } from "./platform-support-intake-panel";

const scope={id:"3cb194a0-6ede-4ca8-b517-d0bd1a91630d",number:"123"};
beforeEach(()=>vi.stubGlobal("React",React));
afterEach(()=>vi.unstubAllGlobals());
describe("invoice-scoped billing support",()=>{
  it("uses the existing workflow but locks the scope and omits global operations",()=>{
    const markup=renderToStaticMarkup(<PlatformSupportIntakePanel invoiceScope={scope} canResolveBilling/>);
    expect(markup).toContain("Billing requests for invoice #123");
    expect(markup).toContain("Download audited billing worklist CSV");
    expect(markup).not.toContain("Billing requests only");
    expect(markup).not.toContain("Scan overdue SLAs");
    expect(markup).not.toContain("Customer support intake");
  });
  it("fails closed if the caller lacks billing support authorization",()=>{
    const markup=renderToStaticMarkup(<PlatformSupportIntakePanel invoiceScope={scope}/>);
    expect(markup).toContain("Billing support access denied.");
    expect(markup).not.toContain("Download audited billing worklist CSV");
  });
  it("loads the scoped panel only on demand",()=>{
    const markup=renderToStaticMarkup(<InvoiceScopedBillingSupport {...scope}/>);
    expect(markup).toContain("Linked customer billing requests");
    expect(markup).not.toContain("Billing requests for invoice #123");
  });
});

it("recovers a stale support worklist page and keeps requests within the API cap",()=>{
  expect(recoverBillingSupportPage({page:3,pageSize:50,total:65,items:[]})).toBe(2);
  expect(recoverBillingSupportPage({page:2,pageSize:50,total:0,items:[]})).toBe(1);
  expect(recoverBillingSupportPage({page:1,pageSize:50,total:100,items:[]})).toBe(1);
  expect(billingSupportLastPage(500000,50)).toBe(9999);
});
it("does not offer an approximate billing-only filter to general support without billing grants",()=>{
  expect(renderToStaticMarkup(<PlatformSupportIntakePanel/>)).not.toContain("Billing requests only");
});
