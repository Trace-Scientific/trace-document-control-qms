import { describe, expect, it } from "vitest";
import { classifyPaymentReminder, paymentReminderDeliveryAvailable } from "./payment-reminder-preview";

describe("payment reminder preview", () => {
  const now = new Date("2026-12-19T23:59:59Z");
  const invoice = { status: "ISSUED", balanceDueCents: 100, dueDate: new Date("2026-12-19T00:00:00Z") };
  it("uses UTC calendar days and a seven-day preview window", () => {
    expect(classifyPaymentReminder(invoice, now)).toBe("DUE_TODAY");
    expect(classifyPaymentReminder({ ...invoice, dueDate: new Date("2026-12-18T23:59:59Z") }, now)).toBe("OVERDUE");
    expect(classifyPaymentReminder({ ...invoice, dueDate: new Date("2026-12-26T23:59:59Z") }, now)).toBe("DUE_SOON");
    expect(classifyPaymentReminder({ ...invoice, dueDate: new Date("2026-12-27T00:00:00Z") }, now)).toBeNull();
  });
  it("excludes drafts, voids, settled balances and invalid input", () => {
    for (const status of ["DRAFT", "VOIDED"]) expect(classifyPaymentReminder({ ...invoice, status }, now)).toBeNull();
    for (const balanceDueCents of [0, -1, NaN, Infinity, 0.5]) expect(classifyPaymentReminder({ ...invoice, balanceDueCents }, now)).toBeNull();
    expect(classifyPaymentReminder({ ...invoice, dueDate: null }, now)).toBeNull();
    expect(classifyPaymentReminder({ ...invoice, dueDate: new Date(NaN) }, now)).toBeNull();
    expect(classifyPaymentReminder(invoice, new Date(NaN))).toBeNull();
  });
  it("keeps delivery unavailable", () => {
    expect(paymentReminderDeliveryAvailable).toBe(false);
  });
});
