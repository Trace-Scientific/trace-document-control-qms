import type { BillingSettlementTotals } from "@/lib/billing/client-history";
import { formatReceivablesAmount } from "@/lib/platform/receivables-aging";

export function BillingSettlementTotalsTable({ totals }: { totals: readonly BillingSettlementTotals[] }) {
  if (totals.length === 0) return null;
  return <div className="table-wrap">
    <table>
      <caption>Totals for all matches</caption>
      <thead><tr><th scope="col">Currency</th><th scope="col">Transactions</th>
        <th scope="col">Original amount</th><th scope="col">Reversed amount</th><th scope="col">Net amount</th>
      </tr></thead>
      <tbody>{totals.map(total => <tr key={total.currency}>
        <th scope="row">{total.currency}</th>
        <td>{BigInt(total.transactionCount).toLocaleString()}</td>
        <td>{formatReceivablesAmount(total.originalCents)}</td>
        <td>{formatReceivablesAmount(total.reversedCents)}</td>
        <td>{formatReceivablesAmount(total.netCents)}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}
