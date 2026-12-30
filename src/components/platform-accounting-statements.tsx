"use client";

import { useCallback,useEffect, useRef, useState } from "react";
import type { StatementDetail, StatementPreview, StatementRegister, StatementReviewHistory, StatementRow } from "@/lib/platform/quickbooks-statement-comparison";
import { formatReceivablesAmount } from "@/lib/platform/receivables-aging";
import { downloadCommercialCsvFile } from "@/lib/platform/commercial-csv";
import { AccountingSubmissionRecovery,useRecoverableAccountingSubmission,type AccountingSubmissionInput } from "./recoverable-accounting-submission";
import { submitWorkspaceChange } from "@/lib/workspace-submission";
import { AccountingExceptionWorklist } from "./platform-accounting-exception-worklist";

const endpoint = "/api/platform/accounting/quickbooks/statements";
const template = "kind,external_reference,invoice_reference,currency,amount_cents";
const filename = "trace-qms-sandbox-statement-comparison.csv";
type Scope = { connectionId: string; customerAccountId: string };
type Customer = { id: string; accountCode: string; displayName: string };
type OpenInvoice = (id: string, button: HTMLButtonElement, refresh: () => void) => void;
const dateTime = (date: string | Date | null | undefined) => date ? new Date(date).toLocaleString() : "—";
const money = (cents: number | null, currency: string | null) => cents === null ? "—" : currency + " " + formatReceivablesAmount(String(cents));
const label = (value: string) => value.replaceAll("_"," ").toLowerCase();
function params(scope: Scope, extras: Record<string,string> = {}) { return new URLSearchParams({ ...scope, ...extras }).toString(); }
async function requestData<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", credentials: "same-origin", ...init });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? "Statement operation unavailable");
  return body.data;
}
function EvidenceRow({ row }: { row: StatementRow }) {
  return <div>
    <strong>Row {row.ordinal} · {row.kind} · {row.sourceLine ? "CSV line " + row.sourceLine : "Absent from supplied snapshot"}</strong>
    <p>Provided: {money(row.sourceCents,row.sourceCurrency)} · local: {money(row.localCents,row.localCurrency)}{row.localStatus && " ("+label(row.localStatus)+")"}{row.invoiceNumber && " · Invoice "+row.invoiceNumber}</p>
    <p>{row.flags.length ? row.flags.map(label).join(" · ") : "No discrepancy in supplied local comparison"}</p>
  </div>;
}
function Totals({ totals }: { totals: StatementPreview["totals"] }) {
  return <div>{totals.map(total => <p key={total.currency+total.kind}><strong>{total.currency} · {label(total.kind)}</strong>: provided {formatReceivablesAmount(total.sourceCents)} ({total.sourceCount}), active local compared {formatReceivablesAmount(total.localMappedCents)} ({total.localCount})</p>)}</div>;
}

export function AccountingStatementDisclosure({ connectionId, customerAccountId, customers, canManage, onOpenInvoice,active,mode,version,onChanged,onBlocked,onModeChange }: {
  connectionId: string; customerAccountId?: string; customers: Customer[]; canManage: boolean; onOpenInvoice: OpenInvoice;
  active:boolean;mode:"exceptions"|"statements";onModeChange:(mode:"exceptions"|"statements")=>void;version:number;onChanged:()=>void;onBlocked:(blocked:boolean)=>void;
}) {
  const [customer,setCustomer] = useState(customerAccountId ?? "");
  const workspace=mode;
  const [busy,setBusy] = useState(false);
  const [caseBlocked,setCaseBlocked]=useState(false);
  useEffect(()=>{onBlocked(busy||caseBlocked);return()=>onBlocked(false);},[busy,caseBlocked,onBlocked]);
  const [requested,setRequested] = useState<{ id:string; visit:number }|null>(null);
  return <section hidden={!active} aria-label="Statement comparison and exception worklist">
    <div className="workspace-disclosure-content">
      <AccountingExceptionWorklist connectionId={connectionId} customerAccountId={customerAccountId} active={active&&workspace==="exceptions"} disabled={busy} version={version} onBlocked={setCaseBlocked} onChanged={onChanged} canManage={canManage}
        onOpenInvoice={onOpenInvoice} onOpenComparison={(customerId,id)=>{setCustomer(customerId);setRequested(previous=>({id,visit:(previous?.visit??0)+1}));onModeChange("statements");}}/>
      <section hidden={workspace!=="statements"} aria-label="Statement comparisons">
      {!customerAccountId && <label>Customer <select value={customer} disabled={busy} onChange={e=>{setCustomer(e.target.value);setRequested(null);}}>
        <option value="">Select a customer</option>{customers.map(c=><option key={c.id} value={c.id}>{c.displayName} · {c.accountCode}</option>)}
      </select></label>}
      {customer && <StatementWorkspace key={connectionId+":"+customer+":"+(requested?.visit??0)} scope={{connectionId,customerAccountId:customer}} canManage={canManage} active={active&&workspace==="statements"} onChanged={onChanged} version={version}
        initialComparison={requested?.id??""} onOpenInvoice={onOpenInvoice} onBusy={setBusy}/>}
      </section>
    </div>
  </section>;
}

function StatementWorkspace({ scope, canManage, initialComparison, onOpenInvoice, onBusy,active,onChanged,version }: { scope: Scope; canManage: boolean; active:boolean;initialComparison:string;version:number;onChanged:()=>void; onOpenInvoice: OpenInvoice; onBusy: (busy:boolean)=>void }) {
  const [register,setRegister] = useState<StatementRegister|null>(null);
  const [selected,setSelected] = useState(initialComparison);
  const [page,setPage] = useState(1);
  const [refresh,setRefresh] = useState(0);
  const [error,setError] = useState("");
  const [importOpen,setImportOpen] = useState(false);
  const [busy,setBusy] = useState(false);
  const query = params(scope,{page:String(page)});
  useEffect(()=>{
    if(!active)return;
    const controller=new AbortController();
    void requestData<StatementRegister>(endpoint+"?"+query,{signal:controller.signal}).then(data=>{
      if(!controller.signal.aborted){setRegister(data);setError("");}
    }).catch(error=>{if(!controller.signal.aborted){setError(error instanceof Error?error.message:"Statement register unavailable");setRegister(null);}});
    return ()=>controller.abort();
  },[query,refresh,active,version]);
  const changeBusy=useCallback((value:boolean)=>{setBusy(value);onBusy(value);},[onBusy]);
  return <section aria-label="Statement comparison register">
    <h4>Recorded sandbox statement comparisons</h4>
    <p>Compare an explicitly supplied statement with existing mappings for this customer and sandbox company. This is not a QuickBooks connection check, a bank reconciliation, or authorization to correct the ledger.</p>
    <button type="button" disabled={busy} onClick={()=>{setRegister(null);setRefresh(n=>n+1);}}>Refresh register</button>
    {canManage && !importOpen && <button type="button" disabled={busy} onClick={()=>{setImportOpen(true);setSelected("");}}>Prepare statement comparison</button>}
    {importOpen && canManage && <StatementImport scope={scope} onBusy={changeBusy} onCancel={()=>setImportOpen(false)} onRecorded={id=>{
      setImportOpen(false);setSelected(id);setPage(1);setRegister(null);setRefresh(n=>n+1);onChanged();
    }}/>}
    {error&&<p role="alert">{error}</p>}
    {register&&<>
      {!register.rows.length&&<p>No statement comparisons recorded on this page.</p>}
      {register.rows.map(row=><article key={row.id}>
        <h5>{row.sourceLabel}</h5>
        <p>{dateTime(row.recordedAt)} · {label(row.coverage)} · {row.sourceCount} supplied · {row.exceptionCount} flagged out of {row.rowCount}</p>
        <button type="button" disabled={busy||importOpen} onClick={()=>setSelected(row.id)}>{selected===row.id?"Comparison selected":"Open comparison"}</button>
      </article>)}
      <button type="button" disabled={page===1||busy} onClick={()=>{setRegister(null);setPage(n=>n-1);}}>Previous comparisons</button>
      <span> Page {page} </span>
      <button type="button" disabled={!register.hasMore||busy} onClick={()=>{setRegister(null);setPage(n=>n+1);}}>Next comparisons</button>
    </>}
    {selected&&<StatementDetailView key={selected} scope={scope} comparisonId={selected} canManage={canManage} onBusy={changeBusy}
      onOpenInvoice={onOpenInvoice} onChanged={onChanged} onClose={()=>setSelected("")}/>}
  </section>;
}

function StatementImport({ scope, onBusy, onCancel, onRecorded }: { scope: Scope; onBusy: (busy:boolean)=>void; onCancel:()=>void; onRecorded:(id:string)=>void }) {
  const [csv,setCsv]=useState(template+"\n");
  const [coverage,setCoverage]=useState("PROVIDED_ROWS");
  const [confirmed,setConfirmed]=useState(false);
  const [sourceLabel,setSourceLabel]=useState("");
  const [reason,setReason]=useState("");
  const [preview,setPreview]=useState<StatementPreview|null>(null);
  const [previewPage,setPreviewPage]=useState(1);
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const inFlight=useRef(false);
  // An uncertain submission can be retried with the exact same key and bytes.
  const [pending,setPending]=useState<{ submissionKey:string; expectedDigest:string; sourceLabel:string; reason:string }|null>(null);
  useEffect(()=>{onBusy(busy||!!pending);return()=>onBusy(false);},[busy,pending,onBusy]);
  const fields = { ...scope, coverage, csv, sandboxConfirmed: confirmed };
  function start(){if(inFlight.current)return false;inFlight.current=true;setBusy(true);setNotice("");return true;}
  function end(){inFlight.current=false;setBusy(false);}
  async function compare(){
    if(!confirmed||!start())return;
    setPreview(null);setPending(null);
    try {
      const result=await requestData<StatementPreview>(endpoint,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"PREVIEW",...fields})});
      setPreview(result);setPreviewPage(1);
    }catch(error){setNotice(error instanceof Error?error.message:"Preview unavailable");}finally{end();}
  }
  async function record(){
    if(!preview||!confirmed||!sourceLabel.trim()||!reason.trim()||!start())return;
    const request=pending??{submissionKey:crypto.randomUUID(),expectedDigest:preview.comparisonDigest,sourceLabel:sourceLabel.trim(),reason:reason.trim()};
    setPending(request);
    try{
      const result=await submitWorkspaceChange(endpoint,{action:"RECORD",...fields,...request},"Comparison not recorded");
      if(result.status==="saved"){onRecorded(result.id);return;}
      if(result.status==="rejected"){setNotice(pending?"Identical request rejected: "+result.message+". The original outcome is not confirmed. Inspect the register before preparing another comparison.":result.message);if(!pending){setPending(null);setPreview(null);}}
      else setNotice("Recording not confirmed. Retry the same submission, or explicitly clear the local retry control and inspect the register before preparing another comparison.");
    }finally{end();}
  }
  async function loadFile(file:File|undefined){
    if(!file||!start())return;
    try{
      if(file.size>512000)throw new Error("Select a normalized CSV of no more than 512 KB.");
      const text=await file.text();setCsv(text);setPreview(null);setPending(null);
    }catch(error){setNotice(error instanceof Error?error.message:"File unavailable");}finally{end();}
  }
  return <section aria-label="Prepare statement evidence">
    <h5>Prepare normalized statement</h5>
    <p>Use the supplied template, not an arbitrary QuickBooks export. Enter integer cents and one row per invoice, payment allocation or applied credit. Leave invoice_reference blank only for invoice rows. A header-only file is accepted only when you explicitly confirm a complete empty sandbox inventory. Do not include production, banking or personal information.</p>
    <button type="button" disabled={busy||!!pending} onClick={()=>downloadCommercialCsvFile("sandbox-statement-template.csv",new Blob([template+"\r\n"],{type:"text/csv"}))}>Download CSV template</button>
    <label>Normalized CSV file <input type="file" accept=".csv,text/csv" disabled={busy||!!pending} onChange={event=>void loadFile(event.target.files?.[0])}/></label>
    <label>CSV content <textarea rows={8} maxLength={512000} value={csv} disabled={busy||!!pending} onChange={event=>{setCsv(event.target.value);setPreview(null);}}/></label>
    <label>Coverage <select disabled={busy||!!pending} value={coverage} onChange={event=>{setCoverage(event.target.value);setPreview(null);setConfirmed(false);}}>
      <option value="PROVIDED_ROWS">Compare provided rows only</option><option value="COMPLETE_MAPPED_CUSTOMER">Compare complete current mapped-customer inventory</option>
    </select></label>
    <label><input type="checkbox" checked={confirmed} disabled={busy||!!pending} onChange={event=>{setConfirmed(event.target.checked);setPreview(null);}}/>
      {coverage==="COMPLETE_MAPPED_CUSTOMER"?"I confirm this is a complete current sandbox inventory of all active mapped records for the selected customer.":"I confirm the rows are for the selected sandbox company and customer."}</label>
    <button type="button" disabled={busy||!!pending||!confirmed} onClick={()=>void compare()}>Preview comparison</button>
    <button type="button" disabled={busy||!!pending} onClick={onCancel}>Close preparation</button>
    {notice&&<p role="status">{notice}</p>}
    {pending&&<button type="button" disabled={busy} onClick={()=>{setPending(null);setPreview(null);setNotice("Local retry control cleared. Close preparation and inspect the register before preparing another comparison.");}}>Clear local retry control</button>}
    {preview&&<div>
      <p>{preview.sourceCount} supplied rows · {preview.rowCount} compared rows · {preview.exceptionCount} flagged. Raw external references are not retained in the comparison.</p>
      <Totals totals={preview.totals}/>
      {preview.rows.slice((previewPage-1)*50,previewPage*50).map(row=><EvidenceRow key={row.ordinal} row={row}/>)}
      <button type="button" disabled={previewPage===1} onClick={()=>setPreviewPage(n=>n-1)}>Previous preview rows</button>
      <span> Page {previewPage} of {Math.max(1,Math.ceil(preview.rowCount/50))} </span>
      <button type="button" disabled={previewPage*50>=preview.rowCount} onClick={()=>setPreviewPage(n=>n+1)}>Next preview rows</button>
      <form onSubmit={event=>{event.preventDefault();void record();}}>
        <label>Statement label <input maxLength={120} required disabled={busy||!!pending} value={sourceLabel} onChange={event=>setSourceLabel(event.target.value)}/></label>
        <label>Reason for recording <textarea maxLength={1000} required disabled={busy||!!pending} value={reason} onChange={event=>setReason(event.target.value)}/></label>
        <button type="submit" disabled={busy||!sourceLabel.trim()||!reason.trim()}>{pending?"Retry same submission":"Record immutable comparison"}</button>
      </form>
    </div>}
  </section>;
}

function StatementDetailView({ scope, comparisonId, canManage, onBusy, onOpenInvoice, onClose,onChanged }: {
  onChanged:()=>void;scope:Scope;comparisonId:string;canManage:boolean;onBusy:(busy:boolean)=>void;onOpenInvoice:OpenInvoice;onClose:()=>void;
}) {
  const [view,setView]=useState("exceptions");
  const [page,setPage]=useState(1);
  const [revision,setRevision]=useState(0);
  const [loaded,setLoaded]=useState("");
  const [detail,setDetail]=useState<StatementDetail|null>(null);
  const [error,setError]=useState("");
  const [review,setReview]=useState<number|null>(null);
  const [busy,setBusy]=useState(false);
  const base=params(scope,{comparisonId,view});
  const query=base+"&page="+page;
  const key=query+":"+revision;
  const current=loaded===key?detail:null;
  function refresh(){setRevision(n=>n+1);}
  const changeBusy=useCallback((value:boolean)=>{setBusy(value);onBusy(value);},[onBusy]);
  useEffect(()=>{
    const controller=new AbortController();
    void requestData<StatementDetail>(endpoint+"?"+query,{signal:controller.signal}).then(data=>{
      if(!controller.signal.aborted){setDetail(data);setLoaded(key);setError("");}
    }).catch(error=>{if(!controller.signal.aborted){setError(error instanceof Error?error.message:"Comparison unavailable");setLoaded(key);setDetail(null);}});
    return ()=>controller.abort();
  },[query,key]);
  async function download(){
    changeBusy(true);setError("");
    try{
      const response=await fetch(endpoint+"?"+base+"&format=csv",{cache:"no-store"});
      if(!response.ok)throw new Error((await response.json()).error??"Export unavailable");
      downloadCommercialCsvFile(filename,await response.blob());
    }catch(error){setError(error instanceof Error?error.message:"Export unavailable");}finally{changeBusy(false);}
  }
  return <section aria-label="Statement exception worklist">
    <button type="button" disabled={busy||review!==null} onClick={onClose}>Close comparison</button>
    <label>View <select disabled={busy||review!==null} value={view} onChange={event=>{setView(event.target.value);setPage(1);}}>
      <option value="exceptions">All recorded exceptions</option><option value="follow-up">Follow-up and review deadlines</option><option value="all">All recorded comparison rows</option>
    </select></label>
    <button type="button" disabled={busy||review!==null} onClick={refresh}>Refresh reviews</button>
    <button type="button" disabled={!current||busy||review!==null} onClick={()=>void download()}>Download audited comparison CSV</button>
    {error&&<p role="alert">{error}</p>}
    {!current&&loaded!==key&&<p role="status">Loading recorded comparison…</p>}
    {current&&<>
      <h5>{current.header.sourceLabel} · {dateTime(current.header.recordedAt)}</h5>
      <p>{current.header.reason}</p>
      <p>{current.header.exceptionCount} original discrepancies · {current.pendingPlans} plans awaiting independent review · {current.overdue} overdue deadlines · {current.total} rows in view</p>
      <p>Original evidence remains unchanged. Plan approval is an internal recommendation only; it does not resolve an exception or change QMS or QuickBooks.</p>
      <Totals totals={current.totals}/>
      {!current.total&&<p>No comparison rows match this view.</p>}
      {current.rows.map(row=><article key={row.ordinal}>
        <EvidenceRow row={row}/>
        {!!row.flags.length&&<p>{label(row.state)}{row.overdue?" · overdue":""}{row.latest?.dueAt&&" · Due "+dateTime(row.latest.dueAt)}</p>}
        {row.invoiceId&&<button type="button" disabled={busy||review!==null} onClick={event=>onOpenInvoice(row.invoiceId!,event.currentTarget,refresh)}>Open invoice ledger</button>}
        {!!row.flags.length&&review!==row.ordinal&&<button type="button" disabled={busy||review!==null} onClick={()=>setReview(row.ordinal)}>Review exception</button>}
        {review===row.ordinal&&<StatementReviewEditor key={row.ordinal} scope={scope} comparisonId={comparisonId} ordinal={row.ordinal} canManage={canManage} onBusy={changeBusy}
          onChanged={onChanged} onClose={()=>{setReview(null);refresh();}}/>}
      </article>)}
      <button type="button" disabled={page===1||busy||review!==null} onClick={()=>setPage(n=>n-1)}>Previous rows</button>
      <span> Page {page} of {Math.max(1,Math.ceil(current.total/50))} </span>
      <button type="button" disabled={page*50>=current.total||busy||review!==null} onClick={()=>setPage(n=>n+1)}>Next rows</button>
    </>}
  </section>;
}

function StatementReviewEditor({ scope, comparisonId, ordinal, canManage, onBusy, onClose,onChanged }:{
  onChanged:()=>void;scope:Scope;comparisonId:string;ordinal:number;canManage:boolean;onBusy:(busy:boolean)=>void;onClose:()=>void;
}) {
  const [history,setHistory]=useState<StatementReviewHistory|null>(null);
  const [before,setBefore]=useState<number|null>(null);
  const [revision,setRevision]=useState(0);
  const [notice,setNotice]=useState("");
  const submission=useRecoverableAccountingSubmission(endpoint,"Review not recorded");
  const busy=submission.busy,blocked=!!submission.pending;
  const [decision,setDecision]=useState("");
  const [reason,setReason]=useState("");
  const [due,setDue]=useState("");
  useEffect(()=>{onBusy(busy||blocked);return()=>onBusy(false);},[busy,blocked,onBusy]);
  const query=params(scope,{comparisonId,ordinal:String(ordinal),...(before?{before:String(before)}:{})});
  useEffect(()=>{
    const controller=new AbortController();
    void requestData<StatementReviewHistory>(endpoint+"?"+query,{signal:controller.signal}).then(data=>{
      if(!controller.signal.aborted){setHistory(data);setDecision("");}
    }).catch(error=>{if(!controller.signal.aborted){setHistory(null);setNotice(error instanceof Error?error.message:"Review history unavailable");}});
    return ()=>controller.abort();
  },[query,revision]);
  const options=history?.current?.action==="PROPOSE_PLAN" ?
    history.current.actorIdentityId===history.actorIdentityId ? ["WITHDRAW_PLAN"] : ["APPROVE_PLAN","RETURN_PLAN"] : ["OBSERVE","FOLLOW_UP","PROPOSE_PLAN"];
  const needsDue=["FOLLOW_UP","PROPOSE_PLAN","APPROVE_PLAN"].includes(decision);
  async function save(){
    if(!history||before||!canManage||!options.includes(decision)||!reason.trim()||busy||blocked)return;
    let deadline:string|null=null;
    try{if(needsDue)deadline=new Date(due).toISOString();}catch{setNotice("Invalid deadline.");return;}
    await recordSubmission({action:"REVIEW",...scope,comparisonId,ordinal,expectedSequence:history.current?.sequence??0,
      submissionKey:crypto.randomUUID(),decision,reason:reason.trim(),dueAt:deadline});
  }
  async function recordSubmission(input:AccountingSubmissionInput,retry=false){
    if(!canManage)return;setNotice("");
    const result=await submission.run(input,retry);
    if(!result)return;
    if(result.status==="saved"){setNotice("Review recorded. No correction has been executed.");setReason("");setDue("");onChanged();}
    else if(result.status==="rejected")setNotice(result.message);
    else setNotice("Review not confirmed; refreshing history.");
    setHistory(null);setBefore(null);setRevision(n=>n+1);
  }
  return <section aria-label="Statement review and correction plan">
    <button type="button" disabled={busy} onClick={()=>{setBefore(null);setHistory(null);setRevision(n=>n+1);}}>Refresh history</button>
    <button type="button" disabled={busy||blocked} onClick={onClose}>Close exception review</button>
    {notice&&<p role="status">{notice}</p>}
    {submission.pending&&<AccountingSubmissionRecovery busy={busy} disabled={!canManage}
      onRetry={()=>void recordSubmission(submission.pending!,true)} onClear={()=>{submission.clear();setHistory(null);setRevision(n=>n+1);}}/>}
    {history&&<>
      {!history.rows.length&&<p>No review records.</p>}
      {history.rows.map(item=><div key={item.id}><strong>Review {item.sequence} · {label(item.action)}</strong><p>{item.reason} · {dateTime(item.recordedAt)} · Actor {item.actorIdentityId}{item.dueAt&&" · Due "+dateTime(item.dueAt)}</p></div>)}
      {before&&<button type="button" disabled={busy} onClick={()=>{setHistory(null);setBefore(null);}}>Latest reviews</button>}
      {history.nextBefore&&<button type="button" disabled={busy} onClick={()=>{setHistory(null);setBefore(history.nextBefore);}}>Older reviews</button>}
      {canManage&&!before&&!blocked&&<form onSubmit={event=>{event.preventDefault();void save();}}>
        <label>Review action <select required disabled={busy} value={decision} onChange={event=>{setDecision(event.target.value);setDue("");}}>
          <option value="">Select action</option>{options.map(action=><option key={action} value={action}>{label(action)}</option>)}
        </select></label>
        {history.current?.action==="PROPOSE_PLAN"&&<p>A different authorized reviewer must approve or return the proposal. The proposer may withdraw it.</p>}
        <label>Reason / proposed manual correction <textarea required maxLength={1000} disabled={busy} value={reason} onChange={e=>setReason(e.target.value)}/></label>
        {needsDue&&<label>Due at (local time) <input required type="datetime-local" disabled={busy} value={due} onChange={event=>setDue(event.target.value)}/></label>}
        <button type="submit" disabled={busy||!decision||!reason.trim()||(needsDue&&!due)}>Record review action</button>
      </form>}
    </>}
  </section>;
}
