/** Preview only: no delivery, scheduling, provider calls or ledger writes. */
export const paymentReminderDeliveryAvailable = false as const;

export type ReminderPreviewInvoice = {
  status: string;
  dueDate: Date | null;
  balanceDueCents: number;
};

export type ReminderPreviewKind = "DUE_SOON" | "DUE_TODAY" | "OVERDUE";

const dayMs = 86_400_000;
function utcDay(date: Date): number {
  return Math.floor(date.getTime() / dayMs);
}

/** Call only with an authorized, current ledger snapshot. */
export function classifyPaymentReminder(
  invoice: ReminderPreviewInvoice,
  asOf: Date,
): ReminderPreviewKind | null {
  if (invoice.status !== "ISSUED" ||
      !Number.isSafeInteger(invoice.balanceDueCents) ||
      invoice.balanceDueCents <= 0 ||
      !invoice.dueDate ||
      !Number.isFinite(invoice.dueDate.getTime()) ||
      !Number.isFinite(asOf.getTime())) return null;

  const daysUntilDue = utcDay(invoice.dueDate) - utcDay(asOf);
  if (daysUntilDue < 0) return "OVERDUE";
  if (daysUntilDue === 0) return "DUE_TODAY";
  if (daysUntilDue <= 7) return "DUE_SOON";
  return null;
}
