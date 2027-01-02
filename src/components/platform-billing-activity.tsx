"use client";

import { useEffect, useRef, useState } from "react";
import type { BillingSettlementHistoryRow, BillingSettlementTotals } from "@/lib/billing/client-history";
import { verifyPlatformActivityObservation } from "./billing-observations";
import { BillingDatePreset } from "./billing-date-preset";
import { BillingSettlementTotalsTable } from "./billing-settlement-totals-table";
import { downloadCommercialCsvFile } from "@/lib/platform/commercial-csv";
import { billingHistoryPageCount, date, money } from "./client-billing-format";

type ActivityKind = "PAYMENTS" | "CREDITS";
type ActivityResult = {
  kind: ActivityKind;
  page: number;
  hasMore: boolean;
  pageSize: number;
  matchingRows: string;
  rows: (Omit<BillingSettlementHistoryRow, "transactionAt" | "reversedAt"> & {
    transactionAt: string;
    reversedAt: string | null;
  })[];
};

export function PlatformBillingActivity({ customerAccountId, onOpenInvoice }: {
  customerAccountId: string;
  onOpenInvoice: (id: string, trigger: HTMLButtonElement, refresh: () => void) => void;
}) {
  const endpoint = "/api/platform/customers/" + encodeURIComponent(customerAccountId) + "/billing-activity?";
  const [request, setRequest] = useState({ query: "kind=PAYMENTS", page: 1, revision: 0 });
  const key=JSON.stringify([customerAccountId,request.query,request.page,request.revision]);
  const [observation, setObservation] = useState<{key:string; data: ActivityResult; totals: BillingSettlementTotals[]} | null>(null);
  const result=observation?.key===key?observation:null;
  const [currencies, setCurrencies] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [dateRange, setDateRange] = useState({ start: "", end: "" });
  const [filterError, setFilterError] = useState("");
  const [exporting, setExporting] = useState<"csv" | "totals-csv" | null>(null);
  const [exportError, setExportError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const exportLock = useRef(false);
  const status = useRef<HTMLParagraphElement>(null);
  const returnFocus = useRef<HTMLButtonElement | null>(null);
  const activity = result?.data;
  const pending = !result && !error;

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams(request.query);
    async function fetchPage(page: number) {
      query.set("page", String(page));
      const response = await fetch(endpoint + query, { cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error("Payment and credit history could not be loaded.");
      const body=await response.json();
      verifyPlatformActivityObservation(body,customerAccountId,request.query,page);
      return body as { data: ActivityResult; totals: BillingSettlementTotals[]; currencies: string[] };
    }
    async function fetchActivity() {
      let recovering=false;
      try {
        const body = await fetchPage(request.page);
        if (controller.signal.aborted) return;
        const last = billingHistoryPageCount(body.data.matchingRows,body.data.pageSize);
        if(body.data.page>last){recovering=true;setObservation(null);setRequest(current=>({...current,page:last}));return;}
        setObservation({key,data:body.data,totals:body.totals});
        setCurrencies(body.currencies);
      } catch {
        if (controller.signal.aborted) return;
        setObservation(null);
        setError("Payment and credit history could not be loaded.");
      } finally {
        if (!controller.signal.aborted&&!recovering) setRefreshing(false);
      }
    }
    void fetchActivity();
    return () => controller.abort();
  }, [endpoint, request, key, customerAccountId]);

  useEffect(() => {
    if (refreshing || !returnFocus.current) return;
    if (!returnFocus.current.isConnected && document.activeElement === document.body) status.current?.focus();
    returnFocus.current = null;
  }, [refreshing]);

  function load(query: string, page: number) {
    setError("");
    setExportError("");
    setObservation(null);
    setRequest(current=>({ query, page,revision:current.revision+1 }));
  }

  function refreshAfterInvoice(trigger: HTMLButtonElement) {
    returnFocus.current = trigger;
    setError("");
    setExportError("");
    setRefreshing(true);
    setObservation(null);
    setRequest(current => ({
      ...current,revision:current.revision+1,
      page: current === request ? activity?.page ?? current.page : current.page,
    }));
  }

  async function exportCsv(format: "csv" | "totals-csv") {
    if (!activity || error || exportLock.current || refreshing) return;
    exportLock.current=true;
    setExporting(format);
    setExportError("");
    try {
      const name = `trace-qms-customer-${activity.kind.toLowerCase()}${format === "totals-csv" ? "-totals" : ""}.csv`;
      const response = await fetch(endpoint + request.query + "&format=" + format, { cache: "no-store" });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error ?? "Export unavailable.");
      }
      if (!response.headers.get("Content-Type")?.startsWith("text/csv")) throw new Error("Export unavailable.");
      downloadCommercialCsvFile(name, await response.blob());
    } catch (problem) {
      setExportError(problem instanceof Error ? problem.message : "Export unavailable.");
    } finally {
      exportLock.current=false;setExporting(null);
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
      <BillingDatePreset onSelect={range => { setDateRange(range); setFilterError(""); }} />
      <label>From (UTC) <input name="start" type="date" max="9999-12-31" value={dateRange.start}
        onChange={event => { setDateRange({ ...dateRange, start: event.target.value }); setFilterError(""); }} /></label>
      <label>Through (UTC) <input name="end" type="date" max="9999-12-31" value={dateRange.end}
        onChange={event => { setDateRange({ ...dateRange, end: event.target.value }); setFilterError(""); }} /></label>
      {filterError && <p role="alert">{filterError}</p>}
      <button type="submit" disabled={pending || Boolean(exporting) || refreshing}>Apply activity filters</button>
    </form>
    <p role={error ? "alert" : "status"} ref={status} tabIndex={-1}>
      {refreshing ? "Refreshing payment and credit history…" : pending ? "Loading payment and credit history…"
        : error || (activity?.rows.length ? `${activity.kind === "PAYMENTS" ? "Payments" : "Credits"} · ${activity.matchingRows} matching · Page ${activity.page} of ${billingHistoryPageCount(activity.matchingRows,activity.pageSize)}`
          : activity && `No ${activity.kind.toLowerCase()} match the applied filters.`)}
    </p>
    {error && <button type="button" onClick={() => load(request.query, request.page)}>Retry activity</button>}
    {result && activity && !refreshing && !error && <>
      <BillingSettlementTotalsTable totals={result.totals} />
      {result.totals.length > 0 && <button type="button" disabled={Boolean(exporting) || refreshing} onClick={() => void exportCsv("totals-csv")}>
        {exporting === "totals-csv" ? "Exporting totals…" : `Export ${activity.kind.toLowerCase()} totals CSV`}
      </button>}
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
                aria-disabled={refreshing}
                onClick={event => {
                  if (refreshing) return;
                  const trigger = event.currentTarget;
                  onOpenInvoice(row.invoiceId, trigger, () => refreshAfterInvoice(trigger));
                }}>Invoice {row.invoiceNumber}</button></th>
              <td>{date(row.transactionAt)}{row.method && ` · ${row.method}`}</td>
              <td>{row.reference || "—"}</td>
              <td>{money(row.amountCents, row.currency)}</td><td>{money(row.netAmountCents, row.currency)}</td>
              <td>{row.reversedAt ? `Reversed ${date(row.reversedAt)}` : "Recorded"}</td>
              <td><a href={document}>{isPayment ? "Payment receipt" : "Credit memo"}</a></td>
            </tr>;
          })}</tbody>
        </table>
      </div>}
      <button type="button" disabled={Boolean(exporting) || refreshing} onClick={() => void exportCsv("csv")}>{exporting === "csv" ? "Exporting…" : `Export ${activity.kind.toLowerCase()} CSV`}</button>
      {exportError && <p role="alert">{exportError}</p>}
      {(activity.page > 1 || activity.hasMore) && <nav aria-label="Payment and credit history pages">
        <button type="button" disabled={Boolean(exporting) || refreshing || activity.page === 1} onClick={() => load(request.query, activity.page - 1)}>Previous</button>
        <button type="button" disabled={Boolean(exporting) || refreshing || !activity.hasMore || activity.page === 10000} onClick={() => load(request.query, activity.page + 1)}>Next</button>
      </nav>}
    </>}
  </>;
}
