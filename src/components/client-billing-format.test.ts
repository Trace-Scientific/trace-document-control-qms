import { describe, expect, it } from "vitest";
import { invoicePaymentReference, type ClientInvoicePaymentSnapshot } from "./client-billing-format";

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
