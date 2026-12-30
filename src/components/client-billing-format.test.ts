import { describe, expect, it } from "vitest";
import { boundedBillingPageCount,recoverBoundedBillingPage,billingStatementPageCount,recoverStatementPage,billingHistoryPageCount, billingSupportHistoryLink, billingSupportLink, billingSupportSubject, invoicePaymentReference, type ClientInvoicePaymentSnapshot } from "./client-billing-format";

const invoice: ClientInvoicePaymentSnapshot = {
  invoiceNumber: "INV-001",
  status: "ISSUED",
  currency: "CAD",
  remainingCents: "12545",
  dueAt: "2027-01-01T23:59:59.999Z",
};

describe("invoice payment reference", () => {
  it("copies the exact outstanding amount with currency and the UTC due date", () => {
    expect(invoicePaymentReference(invoice)).toEqual({
      balance: "CAD 125.45",
      due: "2027-01-01",
      text: "Invoice: INV-001\nBalance due: CAD 125.45\nDue date (UTC): 2027-01-01",
    });
  });

  it.each(["0", "-125", "12.50", "invalid"])("omits a payment reference for balance cents %s", remainingCents => {
    expect(invoicePaymentReference({ ...invoice, remainingCents })).toBeNull();
  });

  it("omits a payment reference for voided invoices", () => {
    expect(invoicePaymentReference({ ...invoice, status: "VOIDED" })).toBeNull();
  });
});

describe("subscription support links", () => {
  it.each([
    ["subscription-capacity", "Question about subscription capacity"],
    ["subscription-renewal", "Question about subscription renewal"],
    ["automatic-payments", "Question about automatic payments"],
  ] as const)("opens a Billing request for %s without including account data", (topic, subject) => {
    const url = new URL(billingSupportLink(topic), "https://trace.example");
    expect(Object.fromEntries(url.searchParams)).toEqual({ context: "billing", tab: "support", topic });
    expect(billingSupportSubject(topic, null)).toBe(subject);
  });

  it("ignores unknown topics and invoice questions without a reference", () => {
    expect(billingSupportSubject("constructor", null)).toBe("");
    expect(billingSupportSubject("invoice-question", null)).toBe("");
  });
});

it("links directly to the exact invoice's support history without customer-account data", () => {
  const invoiceId="3cb194a0-6ede-4ca8-b517-d0bd1a91630d";
  const url=new URL(billingSupportHistoryLink(invoiceId),"https://trace.example");
  expect(url.pathname).toBe("/help");
  expect(Object.fromEntries(url.searchParams)).toEqual({context:"billing",tab:"history",invoice:invoiceId});
});

describe("billing history page recovery",()=>{
  it.each([["0",50,1],["1",50,1],["50",50,1],["51",50,2],["100",50,2],["101",50,3],["900719925474099312345",50,10000]] as const)("bounds the page count for %s rows",(rows,size,pages)=>{
    expect(billingHistoryPageCount(rows,size)).toBe(pages);
  });
});

it("bounds statement pagination and recovers only empty out-of-range pages",()=>{
  expect(billingStatementPageCount("0",100)).toBe(1);
  expect(billingStatementPageCount("106",100)).toBe(2);
  expect(billingStatementPageCount("900719925474099300000",100)).toBe(100);
  expect(recoverStatementPage(3,"106",100,0)).toBe(2);
  expect(recoverStatementPage(2,"0",100,0)).toBe(1);
  expect(recoverStatementPage(2,"106",100,6)).toBe(2);
  expect(recoverStatementPage(2,"106",100,0)).toBe(2);
});

it("recovers the exact last available collection or accounting comparison page within the API bound",()=>{
  expect(recoverBoundedBillingPage(9,55,50,200)).toBe(2);
  expect(recoverBoundedBillingPage(4,0,50,200)).toBe(1);
  expect(recoverBoundedBillingPage(2,104,50,200)).toBe(2);
  expect(boundedBillingPageCount(1_000_000,50,200)).toBe(200);
});
