import { clientAgingBuckets, type ClientAgingBucket } from "../billing/client-aging-buckets";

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
  ...clientAgingBuckets.map(({ amount, label, key }) => [amount, label, key] as const),
  ["totalCents", "Total outstanding", "TOTAL"] as const,
];

export type ReceivablesInvoiceBucket = ClientAgingBucket | "TOTAL" | "OVERDUE";
export type ReceivablesInvoiceFilter = {
  customerAccountId: string;
  currency: string;
  bucket: ReceivablesInvoiceBucket;
};

export function formatReceivablesAmount(cents: string): string {
  const value = BigInt(cents);
  const absolute = value < 0n ? -value : value;
  return (value < 0n ? "-" : "") + (absolute / 100n).toString() + "." + (absolute % 100n).toString().padStart(2, "0");
}
