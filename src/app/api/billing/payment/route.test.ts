import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as route from "./route";

const { authenticate, transaction, query, readInvoice } = vi.hoisted(() => ({
  authenticate: vi.fn(), transaction: vi.fn(), query: vi.fn(), readInvoice: vi.fn(),
}));

vi.mock("@/lib/security/authenticated-request", () => ({
  authenticateRequest: authenticate,
  AuthenticationRequiredError: class extends Error {},
}));
vi.mock("@/lib/db", () => ({ db: { $transaction: transaction } }));
vi.mock("@/lib/billing/client-history", () => ({ readClientBillingHistory: readInvoice }));

const requestId = "b11d8713-5f75-4d98-a510-01b0d0547974";
const customerAccountId = "b11d8713-5f75-4d98-a510-01b0d0547975";
const actor = { organizationId: "org1", userId: "user1" };
const tx = { $queryRaw: query };
const invoice = {
  id: requestId, invoiceNumber: "101", currency: "USD", remainingCents: "12550", status: "ISSUED",
  dueAt: new Date("2027-01-01T23:59:59.999Z"),
};
function request(params = "") {
  return new NextRequest("http://localhost/api/billing/payment" + params);
}
function grants(...keys: string[]) {
  query.mockResolvedValueOnce(keys.map(key => ({ key })))
    .mockResolvedValueOnce([{ id: customerAccountId, status: "ACTIVE" }]);
}

beforeEach(() => {
  vi.resetAllMocks();
  authenticate.mockResolvedValue(actor);
  transaction.mockImplementation(async run => run(tx));
});

describe("read-only payment availability", () => {
  it("keeps payment and autopay off even when a preference version exists", async () => {
    grants("billing.payment.manage");
    query.mockResolvedValueOnce([{ version: 4, autopayEnabled: true }]);
    const response = await route.GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ data: {
      onlinePaymentsAvailable: false, autopayAvailable: false, autopayEnabled: false, paymentMethods: [],
      preferenceVersion: 4, invoice: null, reason: "PAYMENT_PROVIDER_NOT_ACTIVATED",
    } });
    expect(readInvoice).not.toHaveBeenCalled();
    expect(Object.keys(route).sort()).toEqual(["GET", "dynamic"]);
  });

  it.each([
    ["ISSUED", "12550", "BALANCE_DUE"],
    ["ISSUED", "0", "NO_BALANCE"],
    ["VOIDED", "0", "VOIDED"],
  ])("uses the tenant ledger for an invoice with status %s and balance %s", async (status, remainingCents, state) => {
    grants("billing.payment.manage", "billing.read");
    query.mockResolvedValueOnce([]);
    readInvoice.mockResolvedValue({ kind: "INVOICES", rows: [{ ...invoice, status, remainingCents }] });
    const response = await route.GET(request("?invoiceId=" + requestId.toUpperCase()));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: {
      invoice: { id: requestId, invoiceNumber: "101", currency: "USD", dueAt: invoice.dueAt.toISOString(), remainingCents, state },
      onlinePaymentsAvailable: false, autopayAvailable: false,
    } });
    expect(readInvoice).toHaveBeenCalledWith(tx, customerAccountId, { kind: "INVOICES", invoiceId: requestId, page: 1 });
    expect(query.mock.calls[0][3].values).toEqual(["billing.payment.manage", "billing.read"]);
  });

  it.each(["billing.payment.manage", "billing.read"])("requires both grants before reading invoice data even with %s", async permission => {
    grants(permission);
    expect((await route.GET(request("?invoiceId=" + requestId))).status).toBe(403);
    expect(readInvoice).not.toHaveBeenCalled();
  });

  it("returns no invoice data for another customer's reference", async () => {
    grants("billing.payment.manage", "billing.read");
    readInvoice.mockResolvedValue({ kind: "INVOICES", rows: [] });
    const response = await route.GET(request("?invoiceId=" + requestId));
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Invoice not found" });
    expect(readInvoice.mock.calls[0][1]).toBe(customerAccountId);
  });

  it.each(["amountCents=1", "currency=EUR", "customerAccountId=other", "cardNumber=not-a-card", "invoiceId=invalid", `invoiceId=${requestId}&invoiceId=${requestId}`])(
    "rejects unsupported parameters before any payment reads (%s)", async params => {
      expect((await route.GET(request("?" + params))).status).toBe(400);
      expect(transaction).not.toHaveBeenCalled();
    },
  );
});
