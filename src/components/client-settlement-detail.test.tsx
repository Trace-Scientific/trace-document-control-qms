import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SettlementReview, type SettlementView } from "./client-settlement-detail";
import { formatFinancialDocument } from "@/lib/billing/client-financial-document";

beforeEach(() => vi.stubGlobal("React", React));
afterEach(() => vi.unstubAllGlobals());
const view: SettlementView = { kind: "receipt", id: "receipt-id", invoiceId: "invoice-id", invoiceNumber: "123",
  customerName: "Synthetic lab", currency: "USD", amountCents: "11000", netAmountCents: "0",
  transactionAt: "2026-12-28T23:59:59Z", recordedAt: "2026-12-29T00:01:00Z",
  reversedAt: "2026-12-30T00:00:00Z", method: "ACH" };
it("displays the original and net amounts, distinct dates and the exact current receipt", () => {
  const html = renderToStaticMarkup(<SettlementReview data={view}/>);
  expect(html).toContain("Reversed");
  expect(html).toContain("Net applied amount");
  expect(html).toContain("110.00");
  expect(html).toContain("0.00");
  expect(html).toContain(view.transactionAt);
  expect(html).toContain(view.recordedAt);
  expect(html).toContain(view.reversedAt);
  expect(html).toContain('data-billing-download="/api/billing/download?kind=receipt&amp;id=receipt-id&amp;format=pdf"');
  expect(html).toContain('data-billing-download="/api/billing/download?kind=receipt&amp;id=receipt-id"');
  expect(html).not.toContain('href="/api/billing/download?kind=receipt&amp;id=receipt-id&amp;format=pdf"');
  expect(html).toContain("not confirmation of bank or payment-provider settlement");
});
it("links the original credit, not the reversal event or invoice, and omits payment method", () => {
  const html = renderToStaticMarkup(<SettlementReview data={{ ...view, kind: "credit", id: "credit-id",
    method: null, reversedAt: null, netAmountCents: "11000" }}/>);
  expect(html).toContain("Applied");
  expect(html).not.toContain("Reversed (UTC)");
  expect(html).not.toContain("Method");
  expect(html).toContain("kind=credit&amp;id=credit-id");
  expect(html).not.toContain("id=invoice-id");
});
it("includes exact receipt ID and current net reversal state alongside existing fields", () => {
  const { rows } = formatFinancialDocument("receipt", { paymentId: view.id, paymentCents: view.amountCents,
    status: "Reversed", netAppliedCents: view.netAmountCents, reversedAt: view.reversedAt });
  expect(rows).toEqual(expect.arrayContaining([["Payment receipt ID", view.id], ["paymentCents", "11000"],
    ["Status", "Reversed"], ["Net applied payment (cents)", "0"], ["reversedAt", view.reversedAt]]));
});
