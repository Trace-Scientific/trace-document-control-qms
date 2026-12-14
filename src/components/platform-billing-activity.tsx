"use client";

import { useEffect, useState } from "react";
import type { BillingSettlementHistoryRow, BillingSettlementTotals } from "@/lib/billing/client-history";
import { formatReceivablesAmount } from "@/lib/platform/receivables-aging";
import { downloadCommercialCsvFile } from "@/lib/platform/commercial-csv";
import { date, money } from "./client-billing-format";

type ActivityKind = "PAYMENTS" | "CREDITS";
type ActivityResult = {
  kind: ActivityKind;
  page: number;
  hasMore: boolean;
  rows: (Omit<BillingSettlementHistoryRow, "transactionAt" | "reversedAt"> & {
    transactionAt: string;
    reversedAt: string | null;
  })[];
};

export function PlatformBillingActivity({ customerAccountId, onOpenInvoice }: {
  customerAccountId: string;
  onOpenInvoice: (id: string, trigger: HTMLButtonElement) => void;
}) {
  const endpoint = "/api/platform/customers/" + encodeURIComponent(customerAccountId) + "/billing-activity?";
  const [request, setRequest] = useState({ query: "kind=PAYMENTS", page: 1 });
  const [result, setResult] = useState<{ data: ActivityResult; totals: BillingSettlementTotals[] } | null>(null);
  const [currencies, setCurrencies] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [filterError, setFilterError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const activity = result?.data;
  const pending = !result && !error;

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams(request.query);
    query.set("page", String(request.page));
    void fetch(endpoint + query, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error("Payment and credit history could not be loaded.");
        const body = await response.json() as { data: ActivityResult; totals: BillingSettlementTotals[]; currencies: string[] };
        if (!controller.signal.aborted) {
          setResult(body);
          setCurrencies(body.currencies);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Payment and credit history could not be loaded.");
      });
    return () => controller.abort();
  }, [endpoint, request]);

  function load(query: string, page: number) {
    setError("");
    setExportError("");
    setResult(null);
    setRequest({ query, page });
  }

  async function exportCsv() {
    if (!activity || exporting) return;
    setExporting(true);
    setExportError("");
    try {
      const name = `trace-qms-customer-${activity.kind.toLowerCase()}.csv`;
      const response = await fetch(endpoint + request.query + "&format=csv", { cache: "no-store" });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error ?? "Export unavailable.");
      }
      if (!response.headers.get("Content-Type")?.startsWith("text/csv")) throw new Error("Export unavailable.");
      downloadCommercialCsvFile(name, await response.blob());
    } catch (problem) {
      setExportError(problem instanceof Error ? problem.message : "Export unavailable.");
    } finally {
      setExporting(false);
    }
  }

  return <>
    <form onSubmit={event => {
      event.preventDefault();
      const query = new URLSearchParams();
      for (const [key, value] of new FormData(event.currentTarget)) {
        if (typeof value === "string" && value.trim()) query.set(key, value.trim());
      }
      const start = query.get("start");
      const end = query.get("end");
      if (start && end && start > end) {
        setFilterError("Enter an end date on or after the start date.");
        return;
      }
      setFilterError("");
      load(query.toString(), 1);
    }}>
      <label>Activity <select name="kind" defaultValue="PAYMENTS">
        <option value="PAYMENTS">Payments</option><option value="CREDITS">Credits</option>
      </select></label>
      <label>Transaction status <select name="status" defaultValue="">
        <option value="">All statuses</option><option value="RECORDED">Recorded</option><option value="REVERSED">Reversed</option>
      </select></label>
      <label>Currency <select name="currency" defaultValue="">
        <option value="">All currencies</option>
        {currencies.map(currency => <option key={currency} value={currency}>{currency}</option>)}
      </select></label>
      <label>Invoice number <input name="number" inputMode="numeric" pattern="[0-9]{1,19}" maxLength={19} /></label>
      <label>Transaction reference <input name="reference" maxLength={200} /></label>
      <label>From (UTC) <input name="start" type="date" max="9999-12-31" /></label>
      <label>Through (UTC) <input name="end" type="date" max="9999-12-31" /></label>
      {filterError && <p role="alert">{filterError}</p>}
      <button type="submit" disabled={pending || exporting}>Apply activity filters</button>
    </form>
    {pending && <p role="status">Loading payment and credit history…</p>}
    {error && <><p role="alert">{error}</p><button type="button" onClick={() => load(request.query, request.page)}>Retry activity</button></>}
    {result && activity && <>
      {result.totals.length > 0 && <div className="table-wrap">
        <table>
          <caption>Totals for all matches</caption>
          <thead><tr><th scope="col">Currency</th><th scope="col">Transactions</th>
            <th scope="col">Original amount</th><th scope="col">Reversed amount</th><th scope="col">Net amount</th>
          </tr></thead>
          <tbody>{result.totals.map(total => <tr key={total.currency}>
            <th scope="row">{total.currency}</th>
            <td>{BigInt(total.transactionCount).toLocaleString()}</td>
            <td>{formatReceivablesAmount(total.originalCents)}</td>
            <td>{formatReceivablesAmount(total.reversedCents)}</td>
            <td>{formatReceivablesAmount(total.netCents)}</td>
          </tr>)}</tbody>
        </table>
      </div>}
      <p role="status">{activity.rows.length ? `${activity.kind === "PAYMENTS" ? "Payments" : "Credits"} · Page ${activity.page}`
        : `No ${activity.kind.toLowerCase()} match the applied filters.`}</p>
      {activity.rows.length > 0 && <div className="table-wrap">
        <table>
          <thead><tr><th scope="col">Invoice</th><th scope="col">{activity.kind === "PAYMENTS" ? "Received" : "Applied"} (UTC)</th>
            <th scope="col">Reference</th><th scope="col">Original amount</th><th scope="col">Net amount</th><th scope="col">Status</th><th scope="col">Document</th>
          </tr></thead>
          <tbody>{activity.rows.map(row => {
            const isPayment = activity.kind === "PAYMENTS";
            const document = "/api/platform/invoices/" + encodeURIComponent(row.invoiceId) + "/document?" + new URLSearchParams({
              kind: isPayment ? "receipt" : "credit", documentId: row.id, format: "print",
            });
            return <tr key={row.id}>
              <th scope="row"><button type="button" className="billing-inline-action"
                onClick={event => onOpenInvoice(row.invoiceId, event.currentTarget)}>Invoice {row.invoiceNumber}</button></th>
              <td>{date(row.transactionAt)}{row.method && ` · ${row.method}`}</td>
              <td>{row.reference || "—"}</td>
              <td>{money(row.amountCents, row.currency)}</td><td>{money(row.netAmountCents, row.currency)}</td>
              <td>{row.reversedAt ? `Reversed ${date(row.reversedAt)}` : "Recorded"}</td>
              <td><a href={document}>{isPayment ? "Payment receipt" : "Credit memo"}</a></td>
            </tr>;
          })}</tbody>
        </table>
      </div>}
      <button type="button" disabled={exporting} onClick={() => void exportCsv()}>{exporting ? "Exporting…" : `Export ${activity.kind.toLowerCase()} CSV`}</button>
      {exportError && <p role="alert">{exportError}</p>}
      {(activity.page > 1 || activity.hasMore) && <nav aria-label="Payment and credit history pages">
        <button type="button" disabled={exporting || activity.page === 1} onClick={() => load(request.query, activity.page - 1)}>Previous</button>
        <button type="button" disabled={exporting || !activity.hasMore || activity.page === 10000} onClick={() => load(request.query, activity.page + 1)}>Next</button>
      </nav>}
    </>}
  </>;
}
