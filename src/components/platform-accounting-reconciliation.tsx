"use client";

import { useEffect, useRef, useState } from "react";
import type { ReconciliationReport, readReconciliationHistory } from "@/lib/platform/quickbooks-local-reconciliation";
import { boundedBillingPageCount,recoverBoundedBillingPage } from "./client-billing-format";
import { downloadCommercialCsvFile } from "@/lib/platform/commercial-csv";
import { formatReceivablesAmount } from "@/lib/platform/receivables-aging";
import { AccountingSubmissionRecovery,useRecoverableAccountingSubmission,type AccountingSubmissionInput } from "./recoverable-accounting-submission";
import { AccountingStatementDisclosure } from "./platform-accounting-statements";
import { selectAccountingSandbox,type AccountingArea,type AccountingFollowup } from "@/lib/platform/accounting-workspace-navigation";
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

export function PlatformAccountingReconciliation({ connectionId, customers, customerAccountId, canManage, onOpenInvoice,active,version,onChanged,onBlocked }: {
  connectionId: string; customers: Customer[]; customerAccountId?: string; canManage: boolean; onOpenInvoice: OpenInvoice;
  active:boolean;version:number;onChanged:()=>void;onBlocked:(blocked:boolean)=>void;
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
  const reviewAnchor=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(reviewId)reviewAnchor.current?.focus();},[reviewId]);
  const base = new URLSearchParams({ connectionId, view, ...(customer ? { customerAccountId: customer } : {}), ...(currency ? { currency } : {}) }).toString();
  const query = base + "&page=" + page;
  const key = query + ":" + revision + ":" + version;
  const validCurrency = currency === "" || currency.length === 3;
  const current = validCurrency && loaded === key ? report : null;
  function refresh() { setRevision(n => n + 1); }
  useEffect(() => {
    if (!validCurrency || !active) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(endpoint + "?" + query, { cache: "no-store", signal: controller.signal });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "Reconciliation unavailable");
        if (!controller.signal.aborted) {
          const data=body.data as ReconciliationReport;
          const target=recoverBoundedBillingPage(data.page,data.total,data.pageSize,200);
          if(target!==data.page){setReport(null);setPage(target);return;}
          setReport(data); setError(""); setLoaded(key);
        }
      } catch (error) {
        if (!controller.signal.aborted) { setReport(null); setError(error instanceof Error ? error.message : "Reconciliation unavailable"); setLoaded(key); }
      }
    })();
    return () => controller.abort();
  }, [query, key, validCurrency,active]);
  async function download() {
    setDownloading(true); setError("");
    try {
      const response = await fetch(endpoint + "?" + base + "&format=csv", { cache: "no-store" });
      if (!response.ok) throw new Error((await response.json()).error ?? "Download unavailable");
      downloadCommercialCsvFile(filename, await response.blob());
    } catch (error) { setError(error instanceof Error ? error.message : "Download unavailable"); }
    finally { setDownloading(false); }
  }

  return <section hidden={!active} aria-label="Sandbox accounting reconciliation">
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
    {reviewId&&<div ref={reviewAnchor} tabIndex={-1}><AccountingReviewEditor key={reviewId} connectionId={connectionId} invoiceId={reviewId} canManage={canManage}
      onBlocked={onBlocked} onChanged={()=>{refresh();onChanged();}} onClose={()=>{setReviewId("");refresh();}}/></div>}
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
      </article>)}
      <div>
        <button type="button" disabled={page === 1 || !!reviewId || downloading} onClick={() => setPage(n => n - 1)}>Previous</button>
        <span> Page {page} of {boundedBillingPageCount(current.total,current.pageSize,200)} </span>
        <button type="button" disabled={page >= boundedBillingPageCount(current.total,current.pageSize,200) || !!reviewId || downloading} onClick={() => setPage(n => n + 1)}>Next</button>
      </div>
    </>}
  </section>;
}

function AccountingReviewEditor({ connectionId, invoiceId, canManage, onClose,onBlocked,onChanged }: {
  connectionId: string; invoiceId: string; canManage: boolean; onClose: () => void;onBlocked:(blocked:boolean)=>void;onChanged:()=>void;
}) {
  const [history, setHistory] = useState<History | null>(null);
  const [notice, setNotice] = useState("");
  const submission=useRecoverableAccountingSubmission(endpoint,"Local review not recorded");
  const busy=submission.busy,blocked=!!submission.pending;
  useEffect(()=>{onBlocked(busy||blocked);return()=>onBlocked(false);},[busy,blocked,onBlocked]);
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
        if (!controller.signal.aborted) { setHistory(body.data); }
      } catch (error) {
        if (!controller.signal.aborted) { setHistory(null); setNotice(error instanceof Error ? error.message : "History unavailable"); }
      }
    })();
    return () => controller.abort();
  }, [query, reload]);
  async function save() {
    if (!history || !canManage || busy || blocked || before) return;
    let deadline:string|null=null;
    try{if(disposition==="FOLLOW_UP")deadline=new Date(followUpAt).toISOString();}catch{setNotice("Enter a valid follow-up date and time.");return;}
    await recordSubmission({connectionId,invoiceId,snapshotHash:history.row.snapshotHash,expectedSequence:history.row.latestReview?.sequence??0,
      submissionKey:crypto.randomUUID(),disposition,followUpAt:deadline,reason:reason.trim()});
  }
  async function recordSubmission(input:AccountingSubmissionInput,retry=false){
    if(!canManage)return;
    setNotice("");
    const result=await submission.run(input,retry);
    if(!result)return;
    if(result.status==="saved"){setNotice("Local review recorded. No mapping, job, or ledger changed.");setReason("");setFollowUpAt("");onChanged();}
    else if(result.status==="rejected")setNotice(result.message);
    else setNotice("Review not confirmed; refreshing history.");
    setHistory(null);setBefore(null);setReload(n=>n+1);
  }
  return <section aria-label="Local accounting review history">
    <p>Observations are attributable and append-only. They never clear a flag, certify provider settlement or authorize corrections.</p>
    <button type="button" disabled={busy} onClick={() => { setHistory(null); setBefore(null); setReload(n => n + 1); }}>Refresh review history</button>
    <button type="button" disabled={busy||blocked} onClick={onClose}>Close review</button>
    {notice && <p role="status">{notice}</p>}
    {submission.pending&&<AccountingSubmissionRecovery busy={busy} disabled={!canManage}
      onRetry={()=>void recordSubmission(submission.pending!,true)} onClear={()=>{submission.clear();setHistory(null);setReload(n=>n+1);}}/>}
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
      {canManage && !before && !blocked && <form onSubmit={event => { event.preventDefault(); void save(); }}>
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

const areaNames:Record<AccountingArea,string>={reconciliation:"Invoice reconciliation",exceptions:"Exceptions and cases",statements:"Statement comparisons",closeout:"Monthly closeout"};
export function AccountingWorkspace({connectionId,customers,customerAccountId,canManage,onOpenInvoice,ledgerRevision=0,embedded=false,onBlocked}:{
  connectionId:string;customers:Customer[];customerAccountId?:string;canManage:boolean;onOpenInvoice:OpenInvoice;ledgerRevision?:number;embedded?:boolean;onBlocked?:(blocked:boolean)=>void;
}){
  const [opened,setOpened]=useState(embedded),[area,setArea]=useState<AccountingArea>("reconciliation");
  const [visited,setVisited]=useState<AccountingArea[]>(["reconciliation"]);
  const [followupCustomer,setFollowupCustomer]=useState("");
  const [localVersion,setLocalVersion]=useState(0);
  const [invoiceBlocked,setInvoiceBlocked]=useState(false),[statementBlocked,setStatementBlocked]=useState(false),[closeoutBlocked,setCloseoutBlocked]=useState(false);
  const blocked=invoiceBlocked||statementBlocked||closeoutBlocked,version=ledgerRevision+localVersion;
  useEffect(()=>{onBlocked?.(blocked);return()=>onBlocked?.(false);},[blocked,onBlocked]);
  const scopedCustomer=customerAccountId||followupCustomer||undefined;
  const heading=useRef<HTMLHeadingElement>(null);
  const focusNext=useRef(false);
  function visit(next:AccountingArea,focus=false){
    if(blocked)return;focusNext.current=focus;setArea(next);setVisited(v=>v.includes(next)?v:[...v,next]);
  }
  useEffect(()=>{if(focusNext.current){focusNext.current=false;heading.current?.focus();}},[area,scopedCustomer]);
  function followup(id:string,next:AccountingFollowup){
    if(blocked||customerAccountId&&id!==customerAccountId)return;
    if(!customerAccountId)setFollowupCustomer(id);
    visit(next,true);
  }
  function changed(){setLocalVersion(n=>n+1);}
  const content=opened&&<div className="workspace-disclosure-content">
      <div role="group" aria-label="Accounting workspace views">
        {(Object.keys(areaNames) as AccountingArea[]).map(a=><button type="button" key={a} aria-pressed={area===a} disabled={blocked&&area!==a} onClick={()=>visit(a)}>{areaNames[a]}</button>)}
      </div>
      <h4 ref={heading} tabIndex={-1}>{areaNames[area]}</h4>
      {blocked&&<p role="status">Finish or recover the current review before changing accounting workspaces.</p>}
      {followupCustomer&&!customerAccountId&&area!=="closeout"&&<p>Following up customer {customers.find(c=>c.id===followupCustomer)?.accountCode??followupCustomer}. <button type="button" disabled={blocked} onClick={()=>setFollowupCustomer("")}>Return to all customers</button></p>}
      {visited.includes("reconciliation")&&<PlatformAccountingReconciliation key={connectionId+":"+(scopedCustomer??"all")} connectionId={connectionId} customers={customers} customerAccountId={scopedCustomer}
        canManage={canManage} onOpenInvoice={onOpenInvoice} active={area==="reconciliation"} version={version} onBlocked={setInvoiceBlocked} onChanged={changed}/>}
      {(visited.includes("exceptions")||visited.includes("statements"))&&<AccountingStatementDisclosure key={connectionId+":"+(scopedCustomer??"all")} connectionId={connectionId} customers={customers}
        customerAccountId={scopedCustomer} canManage={canManage} onOpenInvoice={onOpenInvoice} active={area==="exceptions"||area==="statements"}
        mode={area==="statements"?"statements":"exceptions"} onModeChange={next=>visit(next,true)} version={version} onBlocked={setStatementBlocked} onChanged={changed}/>}
      {visited.includes("closeout")&&<AccountingCloseoutDisclosure connectionId={connectionId} customerAccountId={customerAccountId} canManage={canManage} onOpenInvoice={onOpenInvoice}
        active={area==="closeout"} version={version} onFollowup={followup} onBlocked={setCloseoutBlocked}/>}
    </div>;
  return embedded?<section aria-label="Accounting reconciliation and closeout">{content}</section>:<details className="workspace-disclosure" onToggle={event=>{if(event.currentTarget.open)setOpened(true);}}>
    <summary>Accounting reconciliation and closeout</summary>{content}</details>;
}

// Focused customer workspace can select any registered sandbox without authorizing or reconnecting it.
export function CustomerAccountingReconciliation({ customerAccountId, canManage, onOpenInvoice,ledgerRevision }: {
  customerAccountId: string; canManage: boolean; onOpenInvoice: OpenInvoice;ledgerRevision:number;
}) {
  const [opened, setOpened] = useState(false);
  const [connections, setConnections] = useState<{ id: string; realmId: string }[] | null>(null);
  const [selected, setSelected] = useState("");
  const [blocked,setBlocked]=useState(false),[loading,setLoading]=useState(false);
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
        if (!controller.signal.aborted) { const sandbox=body.data.filter((row: {environment: string}) => row.environment === "SANDBOX") as {id:string;realmId:string}[]; setConnections(sandbox);setSelected(previous=>selectAccountingSandbox(previous,sandbox));setError(""); }
      } catch { if (!controller.signal.aborted) setError("Sandbox connections unavailable"); } finally { if(!controller.signal.aborted)setLoading(false); }
    })();
    return () => controller.abort();
  }, [opened, refresh]);
  return <details className="workspace-disclosure" onToggle={event => { if (event.currentTarget.open&&!opened) {setLoading(true);setOpened(true);} }}>
    <summary>Customer accounting reconciliation</summary>
    {opened && <div className="workspace-disclosure-content">
      <button type="button" disabled={blocked||loading} onClick={() => { setLoading(true);setRefresh(n => n + 1); }}>Refresh sandbox companies</button>
      {error && <p role="alert">{error}</p>}
      {connections && <label>Sandbox company <select value={selected} disabled={blocked||loading} onChange={event => setSelected(event.target.value)}>
        <option value="">Select a sandbox company</option>
        {connections.map(connection => <option key={connection.id} value={connection.id}>Company {connection.realmId}</option>)}
      </select></label>}
      {connections?.length === 0 && <p>No sandbox companies registered.</p>}
      {selected && connections?.some(connection => connection.id === selected) && <div key={selected + ":" + customerAccountId}>
        <AccountingWorkspace connectionId={selected} customers={[]} customerAccountId={customerAccountId} canManage={canManage&&!loading} onOpenInvoice={onOpenInvoice} ledgerRevision={ledgerRevision} embedded onBlocked={setBlocked}/>
      </div>}
    </div>}
  </details>;
}
