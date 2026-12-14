import type { ClientSettlementHistoryRow } from "./client-history";

export function billingSettlementCsvRows(kind: "PAYMENTS" | "CREDITS", rows: readonly ClientSettlementHistoryRow[]) {
  const payments = kind === "PAYMENTS";
  return [
    ["Invoice", "Transaction ID", "Currency", payments ? "Received at (UTC)" : "Applied at (UTC)",
      "Original amount (cents)", "Net amount (cents)", "Status", "Reversed at (UTC)", ...(payments ? ["Method"] : [])],
    ...rows.map(row => [
      row.invoiceNumber, row.id, row.currency, row.transactionAt, row.amountCents,
      row.netAmountCents, row.reversedAt ? "Reversed" : "Recorded", row.reversedAt,
      ...(payments ? [row.method] : []),
    ]),
  ];
}
