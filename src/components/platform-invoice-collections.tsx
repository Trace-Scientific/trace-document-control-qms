"use client";
import { useEffect, useState } from "react";
import type { CollectionReport, CollectionHistory, CollectionRow } from "@/lib/platform/invoice-collections";
import { AccountingSubmissionRecovery, useRecoverableAccountingSubmission } from "./recoverable-accounting-submission";
import { InvoiceScopedBillingSupport } from "./platform-support-intake-panel";
import { boundedBillingPageCount,recoverBoundedBillingPage } from "./client-billing-format";
import { downloadCommercialCsvFile } from "@/lib/platform/commercial-csv";

const path = "/api/platform/invoices/collections";
const labels: Record<string,string> = { NEEDS_REVIEW:"Needs review", EVIDENCE_CHANGED:"Balance evidence changed", DUE:"Follow-up due",
  OWNER_UNASSIGNED:"Needs an owner", OWNER_UNAVAILABLE:"Owner no longer eligible", SCHEDULED:"Scheduled", CURRENT:"Current", NO_BALANCE:"No balance", CONTACT_PLANNED:"Contact planned", AWAITING_CUSTOMER:"Awaiting customer",
  DISPUTE_REVIEW:"Dispute review", INTERNAL_REVIEW:"Internal review" };
const money = (cents:string,currency:string) => {
  const value=BigInt(cents), absolute=value<0n?-value:value;
  return `${currency} ${value<0n?"-":""}${(absolute/100n).toLocaleString("en-US")}.${String(absolute%100n).padStart(2,"0")}`;
};
const date = (value:string|Date) => new Date(value).toISOString().slice(0,10);
const timestamp = (value:string|Date) => new Date(value).toLocaleString();
async function load<T>(url:string,signal:AbortSignal):Promise<T>{
  const response=await fetch(url,{credentials:"same-origin",cache:"no-store",signal});
  if(!response.ok) throw new Error("Collection information could not be loaded. Refresh or narrow your filters.");
  return (await response.json()).data;
}

export function PlatformInvoiceCollections({canManage,canReviewSupport=false,focusedCustomerId,ledgerRevision,onOpenInvoice}:{
  canManage:boolean;canReviewSupport?:boolean;focusedCustomerId?:string;ledgerRevision:number;
  onOpenInvoice:(id:string,trigger:HTMLButtonElement,refresh?:()=>void)=>void;
}){
  const [open,setOpen]=useState(false),[view,setView]=useState("attention"),[focus,setFocus]=useState("all"),[currency,setCurrency]=useState(""),[currencyInput,setCurrencyInput]=useState(""),[query,setQuery]=useState(""),[search,setSearch]=useState(""),[page,setPage]=useState(1);
  const [refresh,setRefresh]=useState(0),[result,setResult]=useState<{key:string;data:CollectionReport}|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false),[exporting,setExporting]=useState(false);
  const [selected,setSelected]=useState<CollectionRow|null>(null);
  const params=new URLSearchParams({view,focus});
  if(focusedCustomerId)params.set("customerAccountId",focusedCustomerId);
  if(currency)params.set("currency",currency);
  if(search)params.set("search",search);
  const filter=params.toString(), url=path+"?"+filter+"&page="+page;
  const requestKey=url+":"+refresh+":"+ledgerRevision;
  const report=result?.key===requestKey?result.data:null;
  const reload=()=>setRefresh(v=>v+1);
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    void load<CollectionReport>(url,controller.signal).then(data=>{if(!controller.signal.aborted){
      const target=recoverBoundedBillingPage(data.page,data.total,data.pageSize,200);
      if(target!==data.page){setResult(null);setPage(target);return;}
      setResult({key:requestKey,data});setError("");}})
      .catch((e:Error)=>{if(!controller.signal.aborted){setResult(null);setError(e.message);}})
      .finally(()=>{if(!controller.signal.aborted)setBusy(false);});
    return()=>controller.abort();
  },[open,url,requestKey]);
  const change=(action:()=>void)=>{setBusy(true);setResult(null);setPage(1);action();};
  async function download(){
    setExporting(true);
    try{
      const response=await fetch(path+"?"+filter+"&format=csv",{credentials:"same-origin",cache:"no-store"});
      if(!response.ok)throw new Error("Export unavailable. Narrow your filters and retry.");
      downloadCommercialCsvFile("trace-qms-collection-follow-up.csv",await response.blob());
    }catch(e){setError(e instanceof Error?e.message:"Export unavailable");}
    finally{setExporting(false);}
  }
  return <details className="workspace-disclosure" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>Invoice collection follow-up</summary>
    <div className="workspace-disclosure-content">
      <p>Plan internal follow-ups and review disputes. No messages, charges or customer access changes occur here.</p>
      <form className="module-action-row" onSubmit={e=>{e.preventDefault();change(()=>{setSearch(query.trim());setCurrency(currencyInput);reload();});}}>
        <label>View <select value={view} disabled={!!selected} onChange={e=>change(()=>setView(e.target.value))}><option value="attention">Needs attention</option><option value="scheduled">Scheduled</option><option value="outstanding">All outstanding</option><option value="history">Reviewed invoices</option></select></label>
        <label>Responsible operator <select value={focus} disabled={!!selected} onChange={e=>change(()=>setFocus(e.target.value))}><option value="all">All operators</option><option value="mine">Assigned to me</option><option value="unassigned">Needs eligible owner</option></select></label>
        <label>Currency <input size={4} maxLength={3} value={currencyInput} disabled={!!selected} placeholder="All" onChange={e=>setCurrencyInput(e.target.value.toUpperCase().replace(/[^A-Z]/g,""))}/></label>
        <label>Search <input type="search" value={query} disabled={!!selected} maxLength={120} onChange={e=>setQuery(e.target.value)} placeholder="Invoice or customer"/></label>
        <button type="submit" disabled={!!selected||busy||!!currencyInput&&currencyInput.length!==3}>Apply filters</button>
        <button type="button" disabled={busy||!!selected||!!currencyInput&&currencyInput.length!==3} onClick={()=>{setBusy(true);reload();}}>Refresh</button>
        <button type="button" disabled={!report||exporting||busy||!!selected||!!currencyInput&&currencyInput.length!==3} onClick={()=>void download()}>{exporting?"Exporting…":"Export CSV"}</button>
      </form>
      {error&&<p role="alert">{error}</p>}
      {!report&&!error&&open&&<p role="status">Loading collection follow-up…</p>}
      {report&&<><p>{report.total} matching invoices · As of {timestamp(report.asOf)}{report.totals.map(t=>" · "+money(t.balanceCents,t.currency))}</p>
        <div className="table-wrap"><table><thead><tr><th>Invoice / customer</th><th>Due date (UTC)</th><th>Open balance</th><th>Follow-up</th><th>Responsible operator</th><th>Next step</th></tr></thead>
        <tbody>{report.rows.map(row=><tr key={row.id}><td>#{row.invoiceNumber}<br/>{row.customerName} ({row.customerCode})</td><td>{date(row.dueAt)}</td><td>{money(row.balanceCents,row.currency)}</td>
          <td>{labels[row.state]}{row.latestReview&&<><br/>{labels[row.latestReview.disposition]} · {timestamp(row.latestReview.followUpAt)}</>}</td>
          <td>{row.latestReview?.ownerName || "Unassigned"}{row.latestReview?.ownerMembershipId && !row.latestReview.ownerEligible && " · No longer eligible"}</td>
          <td><button type="button" disabled={!!selected} onClick={()=>setSelected(row)}>{canManage&&BigInt(row.balanceCents)>0n?"Review / plan":"View history"}</button>{" "}
            <button type="button" disabled={!!selected} onClick={e=>onOpenInvoice(row.id,e.currentTarget,reload)}>Open invoice</button></td></tr>)}</tbody></table></div>
        {!report.rows.length&&<p>No matching invoices.</p>}
        <div className="module-action-row"><button type="button" disabled={!!selected||busy||page<=1} onClick={()=>{setBusy(true);setPage(v=>v-1);}}>Previous</button>
          <span>Page {page} of {boundedBillingPageCount(report.total,report.pageSize,200)}</span><button type="button" disabled={!!selected||busy||page>=boundedBillingPageCount(report.total,report.pageSize,200)} onClick={()=>{setBusy(true);setPage(v=>v+1);}}>Next</button></div>
      </>}
      {selected&&<CollectionEditor key={selected.id} id={selected.id} invoiceNumber={selected.invoiceNumber} canManage={canManage} canReviewSupport={canReviewSupport} ledgerRevision={ledgerRevision} onSaved={reload} onClose={()=>setSelected(null)}/>}
    </div>
  </details>;
}
function CollectionEditor({id,invoiceNumber,canManage,canReviewSupport,ledgerRevision,onSaved,onClose}:{id:string;invoiceNumber:string;canManage:boolean;canReviewSupport:boolean;ledgerRevision:number;onSaved:()=>void;onClose:()=>void}){
  const [data,setData]=useState<CollectionHistory|null>(null),[error,setError]=useState(""),[message,setMessage]=useState(""),[refresh,setRefresh]=useState(0),[before,setBefore]=useState<number|null>(null);
  const [disposition,setDisposition]=useState("CONTACT_PLANNED"),[followUp,setFollowUp]=useState(""),[reason,setReason]=useState("");
  const [ownerSelection,setOwnerSelection]=useState<string|null>(null);
  const submission=useRecoverableAccountingSubmission(path,"Collection review could not be saved.");
  const reload=()=>{setData(null);setBefore(null);setRefresh(v=>v+1);};
  useEffect(()=>{
    const ctl=new AbortController();
    void load<CollectionHistory>(path+"?invoiceId="+encodeURIComponent(id)+(before?"&before="+before:""),ctl.signal)
      .then(d=>{if(!ctl.signal.aborted){setData(d);setError("");}}).catch((e:Error)=>{if(!ctl.signal.aborted)setError(e.message);});
    return()=>ctl.abort();
  },[id,before,refresh,ledgerRevision]);
  async function save(body:Record<string,unknown>,retry=false){
    const result=await submission.run(body,retry);
    if(!result)return;
    if(result.status==="saved"){
      setMessage("Follow-up recorded.");setReason("");setFollowUp("");setOwnerSelection(null);onSaved();reload();
    }else{setMessage("Save not confirmed. Refresh and review the history before retrying.");reload();}
  }
  const blocked=submission.busy||!!submission.pending;
  const owner=ownerSelection??(data?.row.latestReview?.ownerEligible?data.row.latestReview.ownerMembershipId:data?.currentMembershipId)??"";
  const ownerValid=Boolean(data?.ownerOptions.some(option=>option.id===owner));
  return <section className="module-section-stack" aria-label="Collection review">
    <div className="module-action-row"><h3>Collection review {data&&"#"+data.row.invoiceNumber}</h3><button type="button" disabled={blocked} onClick={onClose}>Close review</button>
      <button type="button" disabled={submission.busy} onClick={reload}>Refresh evidence</button></div>
    {error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}
    {submission.pending&&<AccountingSubmissionRecovery busy={submission.busy} disabled={!canManage} onRetry={()=>void save(submission.pending!,true)} onClear={()=>{submission.clear();reload();}}/>}
    {!data&&!error&&<p role="status">Loading review history…</p>}
    {data&&<><p>{money(data.row.balanceCents,data.row.currency)} · {labels[data.row.state]}</p>
      {canManage&&BigInt(data.row.balanceCents)>0n&&<form className="module-section-stack" onSubmit={e=>{
        e.preventDefault();if(!ownerValid){setMessage("Choose an eligible responsible operator.");return;}const when=new Date(followUp);
        if(!Number.isFinite(when.getTime())||when<=new Date()){setMessage("Choose a future follow-up date and time.");return;}
        void save({invoiceId:id,snapshotHash:data.row.snapshotHash,expectedSequence:data.row.latestReview?.sequence??0,
          submissionKey:crypto.randomUUID(),ownerMembershipId:owner,disposition,followUpAt:when.toISOString(),reason:reason.trim()});
      }}>
        <label>Responsible operator <select required disabled={blocked} value={ownerValid?owner:""} onChange={e=>setOwnerSelection(e.target.value)}><option value="">Select eligible operator</option>{data.ownerOptions.map(option=><option key={option.id} value={option.id}>{option.name || "Platform operator"}{option.id===data.currentMembershipId?" (me)":""}</option>)}</select></label>
        {data.row.latestReview&&!data.row.latestReview.ownerEligible&&<p role="status">Previous review has no eligible owner. Choose a responsible operator for the new review.</p>}
        <label>Disposition <select disabled={blocked} value={disposition} onChange={e=>setDisposition(e.target.value)}>{["CONTACT_PLANNED","AWAITING_CUSTOMER","DISPUTE_REVIEW","INTERNAL_REVIEW"].map(v=><option key={v} value={v}>{labels[v]}</option>)}</select></label>
        <label>Follow-up (local time) <input required type="datetime-local" disabled={blocked} value={followUp} onChange={e=>setFollowUp(e.target.value)}/></label>
        <label>Internal reason (no sensitive personal information) <textarea required maxLength={1000} disabled={blocked} value={reason} onChange={e=>setReason(e.target.value)}/></label>
        <button type="submit" disabled={blocked||!ownerValid||!reason.trim()||!followUp}>Record follow-up</button>
      </form>}
      <h4>Review history</h4>{!data.rows.length?<p>No previous reviews.</p>:<div className="table-wrap"><table><thead><tr><th>Recorded</th><th>Disposition</th><th>Follow-up</th><th>Responsible operator</th><th>Reason</th></tr></thead><tbody>{data.rows.map(r=><tr key={r.id}><td>{timestamp(r.recordedAt)}</td><td>{labels[r.disposition]}</td><td>{timestamp(r.followUpAt)}</td><td>{r.ownerName||"Unassigned"}{r.ownerMembershipId&&!r.ownerEligible&&" · No longer eligible"}</td><td>{r.reason}</td></tr>)}</tbody></table></div>}
      {before&&<button type="button" disabled={submission.busy} onClick={reload}>Latest reviews</button>}
      {data.nextBefore&&<button type="button" disabled={submission.busy} onClick={()=>{setBefore(data.nextBefore);setData(null);}}>Older reviews</button>}
    </>}
    {canReviewSupport&&<InvoiceScopedBillingSupport id={id} number={invoiceNumber}/>}
  </section>;
}
