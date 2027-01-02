"use client";

import { VerifiedFinancialDownload } from "./verified-financial-download";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { getStatementPeriodDates, statementPeriodOptions, type StatementPeriod } from "@/lib/billing/client-statement-period";
import { billingStatementPageCount,recoverStatementPage } from "./client-billing-format";
import {statementObservationKey,verifyStatementObservation} from "./billing-observations";
import { BillingReconciliationPanel } from "./billing-reconciliation-panel";
import type { SettlementOpener } from "./client-settlement-detail";
import type { getClientBillingStatement } from "@/lib/billing/client-statement";

type StatementResult = Awaited<ReturnType<typeof getClientBillingStatement>>;
type Transaction = StatementResult["transactions"][number];
type Statement = Omit<StatementResult, "transactions"> & {
  transactions: (Omit<Transaction, "effectiveAt" | "recordedAt"> & { effectiveAt: string; recordedAt: string })[];
};
type StatementRequest = { start: string; end: string; currency: string | null; page: number };
type StatementResponse = {
  key: string;
} & ({ statement: Statement; error?: never } | { statement?: never; error: string });
const transactionLabels: Record<string, string> = {
  INVOICE_ISSUED: "Invoice issued", INVOICE_VOIDED: "Invoice voided", PAYMENT: "Payment",
  PAYMENT_REVERSAL: "Payment reversal", CREDIT: "Credit", CREDIT_REVERSAL: "Credit reversal",
};
const documentKinds: Partial<Record<string, "receipt" | "credit">> = {
  PAYMENT: "receipt", PAYMENT_REVERSAL: "receipt", CREDIT: "credit", CREDIT_REVERSAL: "credit",
};

function decimal(cents: string) {
  const negative = cents.startsWith("-");
  const digits = (negative ? cents.slice(1) : cents).padStart(3, "0");
  return (negative ? "-" : "") + digits.slice(0, -2) + "." + digits.slice(-2);
}

export type StatementPeriodScope = Pick<StatementRequest, "start" | "end" | "currency">;
type StatementHistoryOpener = (scope: StatementPeriodScope, origin: HTMLButtonElement) => void;
type InvoiceOpener = (invoiceId: string, invoiceNumber: string, origin: HTMLButtonElement) => void;
type StatementPanelProps =
  | { currencies: readonly string[]; onOpenInvoice: InvoiceOpener; onOpenPeriodInvoices?: StatementHistoryOpener; onOpenSettlement?: SettlementOpener; customerAccountId?: never; ledgerRevision?: never }
  | { customerAccountId: string; currencies?: never; onOpenInvoice?: InvoiceOpener; onOpenPeriodInvoices?: never; onOpenSettlement?: never; ledgerRevision?: number };

export function ClientStatementPanel({ currencies, onOpenInvoice, onOpenPeriodInvoices, onOpenSettlement, customerAccountId, ledgerRevision = 0 }: StatementPanelProps) {
  const platformEndpoint = customerAccountId
    ? "/api/platform/customers/" + encodeURIComponent(customerAccountId) + "/billing-statement" : "";
  const [platformCurrencies, setPlatformCurrencies] = useState<string[]>([]);
  const availableCurrencies = currencies ?? platformCurrencies;
  const [period, setPeriod] = useState<StatementPeriod>("this-month");
  const [currency, setCurrency] = useState("");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [request, setRequest] = useState<StatementRequest | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [response, setResponse] = useState<StatementResponse | null>(null);
  const [dateError, setDateError] = useState("");
  const [reconciliationOpen,setReconciliationOpen] = useState(false);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const focusResult = useRef(false);
  const endpoint=platformEndpoint||"/api/billing/statement";
  const key=request?statementObservationKey(endpoint,request,ledgerRevision,refresh):"";
  const currentResponse=response?.key===key?response:null;
  const statement = currentResponse?.statement;
  const lastPage=statement?billingStatementPageCount(statement.matchingTransactions,statement.pageSize):1;
  const settled = Boolean(currentResponse);
  const error = settled ? currentResponse?.error : undefined;
  const pending = Boolean(request && !settled);
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const { start, end } = period === "custom"
    ? { start: customStart, end: customEnd }
    : getStatementPeriodDates(period, now);
  const span = Date.parse(end) - Date.parse(start);
  const validRange = Number.isFinite(span) && span >= 0 && span <= 365 * 86400000 && end <= today;

  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ start: request.start, end: request.end, page: String(request.page) });
    if (request.currency) params.set("currency", request.currency);
    fetch(endpoint + "?" + params, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw Error(response.status === 403 ? "Billing access denied." :
          response.status === 401 ? "Sign in to view statements." :
            response.status === 400 || response.status === 422 ? "Select a valid statement period and currency." :
              response.status === 404 ? "Customer account not found." : "Unable to load the statement.");
        const { data, currencies, customerAccountId:observedAccount } = await response.json() as { data: Statement; currencies?: string[];customerAccountId?:string };
        if(customerAccountId&&observedAccount!==customerAccountId)throw Error("Statement response does not match the requested customer.");
        verifyStatementObservation(data,request);
        if (!controller.signal.aborted) {
          const finalPage=recoverStatementPage(request.page,data.matchingTransactions,data.pageSize,data.transactions.length);
          if(request.page!==finalPage){
            setRequest({...request,page:finalPage});
            return;
          }
          setResponse({ key, statement: data });
          if (currencies) setPlatformCurrencies(currencies);
        }
      })
      .catch(problem => {
        if (!controller.signal.aborted) {
          setResponse({ key, error: problem.message });
        }
      });
    return () => controller.abort();
  }, [request, endpoint, key, customerAccountId]);

  useEffect(() => {
    if (!statement || !focusResult.current) return;
    focusResult.current = false;
    resultHeading.current?.focus();
  }, [statement]);

  function load(next: StatementRequest) {
    setRequest(next);setRefresh(value=>value+1);
  }

  function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending && !statement) return;
    focusResult.current = false;
    if (!validRange) {
      setDateError("Select a date range of up to 366 days, ending today or earlier.");
      return;
    }
    setDateError("");
    load({ start, end, currency: currency || null, page: 1 });
  }

  const downloadable = statement;
  const download = downloadable ? (platformEndpoint || "/api/billing/download") + "?" + new URLSearchParams({
    ...(!platformEndpoint ? { kind: "statement" } : {}),
    start: downloadable.start, end: downloadable.end,
    ...(downloadable.currency ? { currency: downloadable.currency } : {}),
  }) : "";
  const csvFormat = platformEndpoint ? "&format=csv" : "";

  return <section>
    {!platformEndpoint && <h2>Account statements</h2>}
    <form onSubmit={preview}>
      <label>Statement period <select value={period} onChange={event => {
        setPeriod(event.target.value as StatementPeriod);
        setDateError("");
      }}>
        {statementPeriodOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      {period === "custom" ? <>
        <label>Start date <input type="date" required max={today} value={customStart} onChange={event => {
          setCustomStart(event.target.value);
          setDateError("");
        }} /></label>
        <label>End date <input type="date" required max={today} value={customEnd} onChange={event => {
          setCustomEnd(event.target.value);
          setDateError("");
        }} /></label>
      </> : <span>{start} to {end} (UTC)</span>}
      {(availableCurrencies.length > 0 || currency) && <label>Currency <select value={currency} onChange={event => setCurrency(event.target.value)}>
        <option value="">All currencies</option>
        {currency && !availableCurrencies.includes(currency) && <option value={currency}>{currency}</option>}
        {availableCurrencies.map(code => <option key={code} value={code}>{code}</option>)}
      </select></label>}
      <button type="submit" disabled={pending && !statement}>View statement</button>
    </form>
    {dateError && <p role="alert">{dateError}</p>}
    {pending && <p role="status">Loading current statement balances…</p>}
    {error && <p role="alert">{error}</p>}
    {error && request && <button type="button" onClick={() => load({ ...request })}>Retry statement</button>}
    {statement && <>
      <h3 tabIndex={-1} ref={resultHeading}>Statement for {statement.start} to {statement.end} (UTC){statement.currency && ` · ${statement.currency}`}</h3>
      <button type="button" disabled={pending} onClick={() => {
        focusResult.current = true;
        load({ start: statement.start, end: statement.end, currency: statement.currency, page: statement.page });
      }}>Refresh statement</button>
      {onOpenPeriodInvoices && <button type="button" disabled={pending}
        onClick={event => onOpenPeriodInvoices(statement, event.currentTarget)}>View invoices issued in this period</button>}
      {statement.currencyTotals.length > 0 && <div className="table-wrap">
        <table>
          <caption>Balances for the statement period</caption>
          <thead><tr><th scope="col">Currency</th><th scope="col">Opening balance</th>
            <th scope="col">Period change</th><th scope="col">Closing balance</th></tr></thead>
          <tbody>{statement.currencyTotals.map(total => <tr key={total.currency}>
            <th scope="row">{total.currency}</th><td>{decimal(total.openingCents)}</td>
            <td>{decimal(total.periodChangeCents)}</td><td>{decimal(total.closingCents)}</td>
          </tr>)}</tbody>
        </table>
      </div>}
      <p>{statement.matchingTransactions} matching transactions in the applied period{BigInt(statement.matchingTransactions)>10000n?" · first 10,000 available; shorten the date range to view or export the rest":""}.</p>
      {statement.transactions.length === 0 ? <p>{statement.page === 1 ? "No transactions in this period." : "No transactions on this page."}</p> :
        <div className="table-wrap"><table>
          <caption>Statement transactions</caption>
          <thead><tr><th scope="col">Effective date (UTC)</th><th scope="col">Invoice</th><th scope="col">Transaction</th>
            <th scope="col">Currency</th><th scope="col">Amount</th><th scope="col">Running balance</th>
            <th scope="col">Current document</th></tr></thead>
          <tbody>{statement.transactions.map(transaction => {
            const kind = documentKinds[transaction.kind];
            const documentId = kind ? transaction.documentId : transaction.invoiceId;
            const documentLabel = kind === "receipt" ? "Payment receipt" : kind === "credit" ? "Credit memo" : "Invoice copy";
            const platformDocument = "/api/platform/invoices/" + encodeURIComponent(transaction.invoiceId) + "/document";
            function documentUrl(format: "csv" | "print" | "pdf") {
              const params = new URLSearchParams({ format });
              if (!platformEndpoint) {
                params.set("kind", kind ?? "invoice");
                params.set("id", documentId ?? "");
              } else if (kind && documentId) {
                params.set("kind", kind);
                params.set("documentId", documentId);
              }
              return (platformEndpoint ? platformDocument : "/api/billing/download") + "?" + params;
            }
            return <tr key={transaction.id}>
              <td><time dateTime={transaction.effectiveAt}>{transaction.effectiveAt.slice(0, 10)}</time></td>
              <th scope="row">
                {onOpenInvoice
                  ? <button type="button" className="billing-inline-action" aria-label={`Open invoice ${transaction.invoiceNumber}`}
                    onClick={event => onOpenInvoice(transaction.invoiceId, transaction.invoiceNumber, event.currentTarget)}>{transaction.invoiceNumber}</button>
                  : <a href={platformDocument + "?format=print"} aria-label={`Print invoice ${transaction.invoiceNumber}`}>{transaction.invoiceNumber}</a>}
              </th>
              <td>{onOpenSettlement && kind && documentId
                ? <button type="button" className="billing-inline-action"
                  aria-label={`Open ${transactionLabels[transaction.kind].toLowerCase()} ${documentId} for invoice ${transaction.invoiceNumber}`}
                  onClick={event => onOpenSettlement({ kind, id: documentId, invoiceId: transaction.invoiceId,
                    invoiceNumber: transaction.invoiceNumber }, event.currentTarget)}>{transactionLabels[transaction.kind]}</button>
                : transactionLabels[transaction.kind] ?? transaction.kind}</td><td>{transaction.currency}</td>
              <td>{decimal(transaction.amountCents)}</td><td>{decimal(transaction.runningBalanceCents)}</td>
              <td>{documentId ? <details>
                <summary aria-label={`${documentLabel} downloads for invoice ${transaction.invoiceNumber}`}>{documentLabel}</summary>
                <p>{platformEndpoint?<a href={documentUrl("csv")}>CSV</a>:<VerifiedFinancialDownload href={documentUrl("csv")} label="CSV" inline scopeKey={statement.generatedAt}/>} · <a href={documentUrl("print")}>Print</a> ·
                  {" "}{platformEndpoint?<a href={documentUrl("pdf")}>PDF</a>:<VerifiedFinancialDownload href={documentUrl("pdf")} label="PDF" inline scopeKey={statement.generatedAt}/>}</p>
              </details> : "—"}</td>
            </tr>;
          })}</tbody>
        </table></div>}
      {(statement.page > 1 || statement.hasMore) && <nav aria-label="Statement pages">
        <button type="button" disabled={pending || statement.page === 1}
          onClick={() => {
            focusResult.current = true;
            load({ start: statement.start, end: statement.end, currency: statement.currency, page: statement.page - 1 });
          }}>Previous</button>
        <p>Page {statement.page} of {lastPage}</p>
        <button type="button" disabled={pending || !statement.hasMore || statement.page >= 100}
          onClick={() => {
            focusResult.current = true;
            load({ start: statement.start, end: statement.end, currency: statement.currency, page: statement.page + 1 });
          }}>Next</button>
      </nav>}
      {statement.hasMore && statement.page === 100 && <p>Select a shorter date range to view the remaining transactions.</p>}
    </>}
    {statement && settled && <details className="workspace-disclosure" open={reconciliationOpen} onToggle={e=>setReconciliationOpen(e.currentTarget.open)}>
      <summary>Review commercial ledger reconciliation</summary>
      <div className="workspace-disclosure-content">{reconciliationOpen&&<BillingReconciliationPanel
        key={statement.start+":"+statement.end+":"+statement.currency} period={statement} customerAccountId={customerAccountId} onOpenInvoice={onOpenInvoice} revision={statement.generatedAt+":"+ledgerRevision}/>}</div>
    </details>}
    {downloadable && <details className="workspace-disclosure">
        <summary>Download statement · {downloadable.start} to {downloadable.end} (UTC){downloadable.currency && ` · ${downloadable.currency}`}</summary>
        <div className="workspace-disclosure-content">
          <p>Downloads re-read the applied period from the authorized ledger. New recorded transactions may change the results.</p>
          <p>{platformEndpoint?<a href={download+"&scope=period"+csvFormat}>Full statement CSV</a>:<VerifiedFinancialDownload href={download+"&scope=period"} label="Full statement CSV" scopeKey={downloadable.generatedAt}/>}</p>
          <p>Page {downloadable.page} · {platformEndpoint?<a href={download+"&page="+downloadable.page+csvFormat}>CSV</a>:<VerifiedFinancialDownload href={download+"&page="+downloadable.page} label="CSV" inline scopeKey={downloadable.generatedAt}/>} ·
            {" "}<a href={download + "&page=" + downloadable.page + "&format=print"}>Print</a> ·
            {" "}{platformEndpoint?<a href={download+"&page="+downloadable.page+"&format=pdf"}>PDF</a>:<VerifiedFinancialDownload href={download+"&page="+downloadable.page+"&format=pdf"} label="PDF" inline scopeKey={downloadable.generatedAt}/>}
          </p>
        </div>
    </details>}
  </section>;
}
