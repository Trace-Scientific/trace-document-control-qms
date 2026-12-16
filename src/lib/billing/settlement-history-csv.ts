import type { BillingSettlementHistoryRow, BillingSettlementTotals } from "./client-history";

export function billingSettlementCsvRows(
  kind: "PAYMENTS" | "CREDITS",
  rows: readonly BillingSettlementHistoryRow[],
  { includeReference = false }: { includeReference?: boolean } = {},
) {
  const payments = kind === "PAYMENTS";
  return [
    ["Invoice", "Transaction ID", "Currency", payments ? "Received at (UTC)" : "Applied at (UTC)",
      "Original amount (cents)", "Net amount (cents)", "Status", "Reversed at (UTC)", ...(payments ? ["Method"] : []), ...(includeReference ? ["Reference"] : [])],
    ...rows.map(row => [
      row.invoiceNumber, row.id, row.currency, row.transactionAt, row.amountCents,
      row.netAmountCents, row.reversedAt ? "Reversed" : "Recorded", row.reversedAt,
      ...(payments ? [row.method] : []), ...(includeReference ? [row.reference] : []),
    ]),
  ];
}

export function billingSettlementTotalsCsvRows(totals: readonly BillingSettlementTotals[]) {
  return [
    ["Currency", "Transactions", "Original amount (cents)", "Reversed amount (cents)", "Net amount (cents)"],
    ...totals.map(row => [row.currency, row.transactionCount, row.originalCents, row.reversedCents, row.netCents]),
  ];
}
