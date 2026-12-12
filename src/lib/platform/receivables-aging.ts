export type ReceivablesAgingRow = {
  customerAccountId: string;
  customerName: string;
  customerCode: string;
  currency: string;
  currentCents: string;
  days1to30Cents: string;
  days31to60Cents: string;
  days61to90Cents: string;
  days91to120Cents: string;
  over120Cents: string;
  over90Cents: string;
  totalCents: string;
  invoiceCount: string;
};

export const receivablesAgingColumns = [
  ["currentCents", "Current"],
  ["days1to30Cents", "1–30 days"],
  ["days31to60Cents", "31–60 days"],
  ["days61to90Cents", "61–90 days"],
  ["days91to120Cents", "91–120 days"],
  ["over120Cents", "Over 120 days"],
  ["totalCents", "Total outstanding"],
] as const;

export function formatReceivablesAmount(cents: string): string {
  const value = BigInt(cents);
  const absolute = value < 0n ? -value : value;
  return (value < 0n ? "-" : "") + (absolute / 100n).toString() + "." + (absolute % 100n).toString().padStart(2, "0");
}
