import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import BillingPage from "./page";

const { getCookie, getPermissions, getSandboxAccess, sandboxPolicy } = vi.hoisted(() => ({
  getCookie: vi.fn(),
  getPermissions: vi.fn(),
  getSandboxAccess: vi.fn(),
  sandboxPolicy: vi.fn(),
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: getCookie }) }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => { throw new Error(`Redirect to ${path}`); },
}));
vi.mock("@/lib/billing/client-authorization", () => ({
  getClientBillingPermissions: getPermissions,
  ClientBillingAccessDenied: class extends Error {},
}));
vi.mock("@/lib/billing/stripe-sandbox-workbench",()=>({workbenchPolicy:sandboxPolicy,getSandboxWorkbenchAccess:getSandboxAccess}));
vi.mock("@/components/client-billing-center", () => ({
  ClientBillingCenter: ({ linkedInvoiceId, linkedTransaction }: { linkedInvoiceId?: string; linkedTransaction?: {kind:string;id:string} }) =>
    React.createElement("section", { "data-linked-invoice": linkedInvoiceId,
      "data-linked-transaction": linkedTransaction?.id, "data-kind": linkedTransaction?.kind }),
}));

const invoiceId = "b11d8713-5f75-4d98-a510-01b0d0547974";

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("React", React);
  getCookie.mockReturnValue({ value: "test-billing-session" });
  getPermissions.mockResolvedValue(["billing.read"]);
});
afterEach(() => vi.unstubAllGlobals());

async function renderInvoiceLink(invoice: string | string[]) {
  return renderToStaticMarkup(await BillingPage({ searchParams: Promise.resolve({ invoice }) }));
}

it("passes a validated and normalized invoice ID to Billing Center", async () => {
  expect(await renderInvoiceLink(invoiceId.toUpperCase())).toContain(`data-linked-invoice="${invoiceId}"`);
});

it.each([["invalid"], [[invoiceId, invoiceId]]])("rejects an ambiguous or malformed invoice link", async (invoice) => {
  const markup = await renderInvoiceLink(invoice);
  expect(markup).toContain("This invoice link is invalid.");
  expect(markup).not.toContain("data-linked-invoice");
});

it("does not pass invoice navigation to a contact-only session", async () => {
  getPermissions.mockResolvedValue(["billing.contacts.manage"]);
  expect(await renderInvoiceLink(invoiceId)).not.toContain("data-linked-invoice");
});

it("requires sign-in to open a billing invoice link", async () => {
  getCookie.mockReturnValue(undefined);
  await expect(renderInvoiceLink(invoiceId)).rejects.toThrow("Redirect to /login");
  expect(getPermissions).not.toHaveBeenCalled();
});

it("hides the sandbox link unless explicit policy and scoped access are available",async()=>{
  getPermissions.mockResolvedValue(["billing.read","billing.payment.manage"]);
  sandboxPolicy.mockReturnValue(null);
  expect(await renderInvoiceLink(invoiceId)).not.toContain("/billing/sandbox");
  expect(getSandboxAccess).not.toHaveBeenCalled();
  sandboxPolicy.mockReturnValue({});
  getSandboxAccess.mockResolvedValue(null);
  expect(await renderInvoiceLink(invoiceId)).not.toContain("/billing/sandbox");
  getSandboxAccess.mockResolvedValue({actorUserId:invoiceId});
  expect(await renderInvoiceLink(invoiceId)).toContain("/billing/sandbox");
});

it.each(["receipt","credit"] as const)("opens a validated exact %s link without invoice or account parameters",async kind=>{
  const html=renderToStaticMarkup(await BillingPage({searchParams:Promise.resolve({[kind]:invoiceId.toUpperCase()})}));
  expect(html).toContain(`data-linked-transaction="${invoiceId}"`);
  expect(html).toContain(`data-kind="${kind}"`);expect(html).not.toContain("data-linked-invoice");
});
it.each([{receipt:[invoiceId,invoiceId]},{receipt:"invalid"},{receipt:invoiceId,credit:invoiceId},{invoice:invoiceId,credit:invoiceId}])("rejects ambiguous or malformed transaction links",async searchParams=>{
  const html=renderToStaticMarkup(await BillingPage({searchParams:Promise.resolve(searchParams)}));
  expect(html).toContain("This billing reference is invalid.");expect(html).not.toContain("data-linked-transaction");expect(html).not.toContain("data-linked-invoice");
});
it("does not initialize a transaction detail without billing read permission",async()=>{
  getPermissions.mockResolvedValue(["billing.contacts.manage"]);
  const html=renderToStaticMarkup(await BillingPage({searchParams:Promise.resolve({receipt:invoiceId})}));
  expect(html).not.toContain("data-linked-transaction");
});
