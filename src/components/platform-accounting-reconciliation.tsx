"use client";

import { useEffect, useRef, useState } from "react";
import type { ReconciliationReport, readReconciliationHistory } from "@/lib/platform/quickbooks-local-reconciliation";
import { downloadCommercialCsvFile } from "@/lib/platform/commercial-csv";
import { formatReceivablesAmount } from "@/lib/platform/receivables-aging";
import { submitWorkspaceChange } from "@/lib/workspace-submission";
import { AccountingStatementDisclosure } from "./platform-accounting-statements";
import { AccountingCloseoutDisclosure } from "./platform-accounting-closeout";

type Customer = { id: string; accountCode: string; displayName: string };
type History = Awaited<ReturnType<typeof readReconciliationHistory>>;
type OpenInvoice = (id: string, button: HTMLButtonElement, refresh: () => void) => void;
const endpoint = "/api/platform/accounting/quickbooks/reconciliation";
const filename = "trace-qms-sandbox-accounting-reconciliation.csv";
const dateTime = (date: Date | string | null | undefined) => date ? new Date(date).toLocaleString() : "—";
const flagLabels: Record<string, string> = {
  CUSTOMER_MAPPING_MISSING: "Customer mapping missing",
  INVOICE_MAPPING_MISSING: "Issued invoice not mapped",
  NON_ISSUED_INVOICE_MAPPED: "Non-issued invoice still mapped",
  CREDIT_WITHOUT_INVOICE_MAPPING: "Mapped credit without invoice mapping",
  LOCAL_PAYMENT_UNMAPPED: "Active local payment not mapped",
  LOCAL_CREDIT_UNMAPPED: "Active local credit not mapped",
  MAPPED_PAYMENT_REVERSED_LOCALLY: "Mapped payment reversed locally",
  MAPPED_CREDIT_REVERSED_LOCALLY: "Mapped credit reversed locally",
  CUSTOMER_EXPORT_SUCCESS_WITHOUT_MAPPING: "Customer export success without mapping",
  INVOICE_EXPORT_SUCCESS_WITHOUT_MAPPING: "Invoice export success without mapping",
  CUSTOMER_EXPORT_NEEDS_REVIEW: "Customer export requires review",
  INVOICE_EXPORT_NEEDS_REVIEW: "Invoice export requires review",
};

export function PlatformAccountingReconciliation({ connectionId, customers, customerAccountId, canManage, onOpenInvoice }: {
  connectionId: string; customers: Customer[]; customerAccountId?: string; canManage: boolean; onOpenInvoice: OpenInvoice;
}) {
  const [customer, setCustomer] = useState(customerAccountId ?? "");
  const [currency, setCurrency] = useState("");
  const [view, setView] = useState("attention");
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [report, setReport] = useState<ReconciliationReport | null>(null);
  const [loaded, setLoaded] = useState("");
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [reviewId, setReviewId] = useState("");
  const base = new URLSearchParams({ connectionId, view, ...(customer ? { customerAccountId: customer } : {}), ...(currency ? { currency } : {}) }).toString();
  const query = base + "&page=" + page;
  const key = query + ":" + revision;
  const validCurrency = currency === "" || currency.length === 3;
  const current = validCurrency && loaded === key ? report : null;
  function refresh() { setRevision(n => n + 1); }
  useEffect(() => {
    if (!validCurrency) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(endpoint + "?" + query, { cache: "no-store", signal: controller.signal });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "Reconciliation unavailable");
        if (!controller.signal.aborted) { setReport(body.data); setError(""); setLoaded(key); }
      } catch (error) {
        if (!controller.signal.aborted) { setReport(null); setError(error instanceof Error ? error.message : "Reconciliation unavailable"); setLoaded(key); }
      }
    })();
    return () => controller.abort();
  }, [query, key, validCurrency]);
  async function download() {
    setDownloading(true); setError("");
    try {
      const response = await fetch(endpoint + "?" + base + "&format=csv", { cache: "no-store" });
      if (!response.ok) throw new Error((await response.json()).error ?? "Download unavailable");
      downloadCommercialCsvFile(filename, await response.blob());
    } catch (error) { setError(error instanceof Error ? error.message : "Download unavailable"); }
    finally { setDownloading(false); }
  }

  return <section aria-label="Sandbox accounting reconciliation">
    <h4>Local accounting reconciliation</h4>
    <p>Compare local invoice, payment and credit records with mappings in this sandbox company. These amounts are not QuickBooks balances; flags identify review opportunities, not confirmed accounting errors. No provider requests, transfers, or corrections are made.</p>
    {!customerAccountId && <label>Customer <select value={customer} disabled={downloading || !!reviewId} onChange={event => { setCustomer(event.target.value); setPage(1); }}>
      <option value="">All mapped or referenced customers</option>
      {customers.map(account => <option key={account.id} value={account.id}>{account.displayName} · {account.accountCode}</option>)}
    </select></label>}
    <label>Currency <input value={currency} disabled={downloading || !!reviewId} maxLength={3} placeholder="All" onChange={event => { setCurrency(event.target.value.toUpperCase().replace(/[^A-Z]/g,"")); setPage(1); }} /></label>
    <label>View <select value={view} disabled={downloading || !!reviewId} onChange={event => { setView(event.target.value); setPage(1); }}>
      <option value="attention">Mapping and export flags</option><option value="follow-up">Follow-up and stale reviews</option><option value="all">All scoped invoices</option>
    </select></label>
    <button type="button" disabled={downloading || !!reviewId} onClick={() => { setPage(1); refresh(); }}>Refresh comparison</button>
    <button type="button" disabled={!current || downloading || !!reviewId} onClick={() => void download()}>{downloading ? "Downloading…" : "Download audited reconciliation CSV"}</button>
    {error && loaded === key && <p role="alert">{error}</p>}
    {!validCurrency && <p role="status">Enter a three-letter currency code or clear the filter.</p>}
    {validCurrency && loaded !== key && <p role="status">Loading local comparison…</p>}
    {current && <>
      <p>Observed {dateTime(current.asOf)} · {current.candidateCount} scoped invoices · {current.attentionCount} flagged · {current.total} in this view</p>
      {current.totals.map(amount => <p key={amount.currency}><strong>{amount.currency}</strong> · {amount.invoices} invoices · issued total {formatReceivablesAmount(amount.invoiceCents)} · local balance {formatReceivablesAmount(amount.balanceCents)} · mapped/local net payments {formatReceivablesAmount(amount.mappedPaymentCents)} / {formatReceivablesAmount(amount.paymentCents)} · mapped/local net credits {formatReceivablesAmount(amount.mappedCreditCents)} / {formatReceivablesAmount(amount.creditCents)}</p>)}
      {!current.total && <p>No invoice records match these filters.</p>}
      {current.rows.map(row => <article key={row.id}>
        <h5>Invoice {row.invoiceNumber} · {row.customerCode} · {row.status}</h5>
        <p>{row.currency} {formatReceivablesAmount(String(row.amountCents))} invoice snapshot · local balance {formatReceivablesAmount(row.balanceCents)}</p>
        <p>Net payments: {formatReceivablesAmount(row.paymentCents)} (mapped {formatReceivablesAmount(row.mappedPaymentCents)}, unmapped {formatReceivablesAmount(row.unmappedPaymentCents)}) · Net credits: {formatReceivablesAmount(row.creditCents)} (mapped {formatReceivablesAmount(row.mappedCreditCents)}, unmapped {formatReceivablesAmount(row.unmappedCreditCents)})</p>
        <p>Customer {row.customerMapped ? "mapped" : "not mapped"} · invoice {row.invoiceMapped ? "mapped" : "not mapped"} · locally reversed mapped payments/credits: {row.reversedMappedPayments}/{row.reversedMappedCredits}</p>
        <p>{row.flags.length ? row.flags.map(flag => flagLabels[flag] ?? flag).join(" · ") : "No local mapping or export flags"}</p>
        <p>Review: {row.reviewState.replaceAll("_", " ").toLowerCase()}{row.latestReview?.followUpAt && " · Follow-up: " + dateTime(row.latestReview.followUpAt)}</p>
        <button type="button" disabled={!!reviewId} onClick={event => onOpenInvoice(row.id, event.currentTarget, refresh)}>Open invoice ledger</button>
        {reviewId !== row.id && <button type="button" disabled={!!reviewId || downloading} onClick={() => setReviewId(row.id)}>Review history and follow-up</button>}
        {reviewId === row.id && <AccountingReviewEditor key={row.id} connectionId={connectionId} invoiceId={row.id} canManage={canManage}
          onClose={() => { setReviewId(""); refresh(); }} />}
      </article>)}
      <div>
        <button type="button" disabled={page === 1 || !!reviewId || downloading} onClick={() => setPage(n => n - 1)}>Previous</button>
        <span> Page {page} of {Math.max(1, Math.ceil(current.total / current.pageSize))} </span>
        <button type="button" disabled={page * current.pageSize >= current.total || !!reviewId || downloading} onClick={() => setPage(n => n + 1)}>Next</button>
      </div>
    </>}
  </section>;
}

function AccountingReviewEditor({ connectionId, invoiceId, canManage, onClose }: {
  connectionId: string; invoiceId: string; canManage: boolean; onClose: () => void;
}) {
  const [history, setHistory] = useState<History | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const inFlight = useRef(false);
  const [reload, setReload] = useState(0);
  const [before, setBefore] = useState<number | null>(null);
  const [disposition, setDisposition] = useState<"OBSERVED" | "FOLLOW_UP">("FOLLOW_UP");
  const [followUpAt, setFollowUpAt] = useState("");
  const [reason, setReason] = useState("");
  const query = new URLSearchParams({ connectionId, invoiceId, ...(before ? { before: String(before) } : {}) }).toString();
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(endpoint + "?" + query, { cache: "no-store", signal: controller.signal });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "History unavailable");
        if (!controller.signal.aborted) { setHistory(body.data); setBlocked(false); }
      } catch (error) {
        if (!controller.signal.aborted) { setHistory(null); setNotice(error instanceof Error ? error.message : "History unavailable"); }
      }
    })();
    return () => controller.abort();
  }, [query, reload]);
  async function save() {
    if (!history || !canManage || inFlight.current || blocked || before) return;
    inFlight.current = true;
    setBusy(true); setNotice("");
    try {
      const result = await submitWorkspaceChange(endpoint, {
        connectionId, invoiceId, snapshotHash: history.row.snapshotHash, expectedSequence: history.row.latestReview?.sequence ?? 0,
        submissionKey: crypto.randomUUID(), disposition, followUpAt: disposition === "FOLLOW_UP" ? new Date(followUpAt).toISOString() : null, reason,
      }, "Local review not recorded");
      if (result.status === "saved") { setNotice("Local review recorded. No mapping, job, or ledger changed."); setReason(""); setFollowUpAt(""); }
      else setNotice(result.status === "rejected" ? result.message : "Review not confirmed. Refresh history before trying again.");
      setBlocked(true); setHistory(null);
      if (result.status !== "unconfirmed") setReload(n => n + 1);
    } catch { setNotice("Enter a valid follow-up date and time."); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <section aria-label="Local accounting review history">
    <p>Observations are attributable and append-only. They never clear a flag, certify provider settlement or authorize corrections.</p>
    <button type="button" disabled={busy} onClick={() => { setHistory(null); setBefore(null); setReload(n => n + 1); }}>Refresh review history</button>
    <button type="button" disabled={busy} onClick={onClose}>Close review</button>
    {notice && <p role="status">{notice}</p>}
    {!history && <p>Review history not loaded.</p>}
    {history && <>
      <p>Current comparison: {history.row.currency} {formatReceivablesAmount(history.row.balanceCents)} local balance · net payment {formatReceivablesAmount(history.row.paymentCents)} (mapped {formatReceivablesAmount(history.row.mappedPaymentCents)}) · net credit {formatReceivablesAmount(history.row.creditCents)} (mapped {formatReceivablesAmount(history.row.mappedCreditCents)})</p>
      <p>{history.row.flags.map(flag => flagLabels[flag] ?? flag).join(" · ") || "No local flags"} · {history.row.reviewState.replaceAll("_"," ").toLowerCase()}</p>
      {!history.rows.length && <p>No recorded reviews.</p>}
      {history.rows.map(item => <div key={item.id}>
        <p><strong>Review {item.sequence} · {item.disposition === "FOLLOW_UP" ? "Follow-up" : "Observed"}</strong> · {dateTime(item.recordedAt)} · {item.snapshotHash === history.row.snapshotHash ? "Current evidence" : "Earlier evidence"}</p>
        <p>{item.reason} · Actor {item.actorIdentityId}{item.followUpAt && " · Follow-up " + dateTime(item.followUpAt)}</p>
      </div>)}
      {before && <button type="button" disabled={busy} onClick={() => { setHistory(null); setBefore(null); }}>Latest reviews</button>}
      {history.nextBefore && <button type="button" disabled={busy} onClick={() => { setHistory(null); setBefore(history.nextBefore); }}>Older reviews</button>}
      {canManage && !before && <form onSubmit={event => { event.preventDefault(); void save(); }}>
        <label>Disposition <select disabled={busy || blocked} value={disposition} onChange={event => setDisposition(event.target.value as typeof disposition)}>
          <option value="FOLLOW_UP">Needs manual follow-up</option><option value="OBSERVED">Observation recorded</option>
        </select></label>
        {disposition === "FOLLOW_UP" && <label>Follow-up date and time (local) <input type="datetime-local" required disabled={busy || blocked} value={followUpAt} onChange={event => setFollowUpAt(event.target.value)} /></label>}
        <label>Review reason <textarea required maxLength={1000} disabled={busy || blocked} value={reason} onChange={event => setReason(event.target.value)} /></label>
        <button type="submit" disabled={busy || blocked || !reason.trim() || (disposition === "FOLLOW_UP" && !followUpAt)}>Record local review</button>
      </form>}
    </>}
  </section>;
}

export function AccountingReconciliationDisclosure(props: Parameters<typeof PlatformAccountingReconciliation>[0]) {
  const [opened, setOpened] = useState(false);
  return <details className="workspace-disclosure" onToggle={event => { if (event.currentTarget.open) setOpened(true); }}>
    <summary>Accounting reconciliation and follow-up</summary>
    <div className="workspace-disclosure-content">{opened && <PlatformAccountingReconciliation {...props} />}</div>
  </details>;
}

// Focused customer workspace can select any registered sandbox without authorizing or reconnecting it.
export function CustomerAccountingReconciliation({ customerAccountId, canManage, onOpenInvoice }: {
  customerAccountId: string; canManage: boolean; onOpenInvoice: OpenInvoice;
}) {
  const [opened, setOpened] = useState(false);
  const [connections, setConnections] = useState<{ id: string; realmId: string }[] | null>(null);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (!opened) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/platform/accounting/quickbooks/connections", { cache: "no-store", signal: controller.signal });
        const body = await response.json();
        if (!response.ok || !Array.isArray(body.data)) throw new Error("Sandbox connections unavailable");
        if (!controller.signal.aborted) { setConnections(body.data.filter((row: {environment: string}) => row.environment === "SANDBOX")); setError(""); }
      } catch { if (!controller.signal.aborted) setError("Sandbox connections unavailable"); }
    })();
    return () => controller.abort();
  }, [opened, refresh]);
  return <details className="workspace-disclosure" onToggle={event => { if (event.currentTarget.open) setOpened(true); }}>
    <summary>Customer accounting reconciliation</summary>
    {opened && <div className="workspace-disclosure-content">
      <button type="button" onClick={() => { setConnections(null); setSelected(""); setRefresh(n => n + 1); }}>Refresh sandbox companies</button>
      {error && <p role="alert">{error}</p>}
      {connections && <label>Sandbox company <select value={selected} onChange={event => setSelected(event.target.value)}>
        <option value="">Select a sandbox company</option>
        {connections.map(connection => <option key={connection.id} value={connection.id}>Company {connection.realmId}</option>)}
      </select></label>}
      {connections?.length === 0 && <p>No sandbox companies registered.</p>}
      {selected && connections?.some(connection => connection.id === selected) && <div key={selected + ":" + customerAccountId}>
        <PlatformAccountingReconciliation connectionId={selected} customers={[]} customerAccountId={customerAccountId} canManage={canManage} onOpenInvoice={onOpenInvoice} />
        <AccountingStatementDisclosure connectionId={selected} customers={[]} customerAccountId={customerAccountId} canManage={canManage} onOpenInvoice={onOpenInvoice} />
        <AccountingCloseoutDisclosure connectionId={selected} customerAccountId={customerAccountId} canManage={canManage} onOpenInvoice={onOpenInvoice} />
      </div>}
    </div>}
  </details>;
}
