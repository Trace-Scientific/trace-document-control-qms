"use client";
import {useEffect,useRef,useState} from "react";
import {verifyContractHistoryObservation} from "./billing-observations";
import type {ClientContractRecord} from "@/lib/billing/client-contract-history";
import {downloadCommercialCsvFile} from "@/lib/platform/commercial-csv";

export type SerializedClientContract=Omit<ClientContractRecord,"startsAt"|"endsAt"|"activatedAt"> & {startsAt:string;endsAt:string|null;activatedAt:string|null};
type ContractHistory={rows:SerializedClientContract[];total:number;page:number;pageSize:number;hasMore:boolean;observedAt:string};
export type ContractHistoryTarget={id:string;label:string};
type OpenInvoices=(contract:ContractHistoryTarget,trigger:HTMLButtonElement)=>void;
const labels:Record<string,string>={ALL:"All recorded",ACTIVE:"Active",SUSPENDED:"Suspended",EXPIRED:"Expired",CANCELLED:"Cancelled"};
const termLabels={CURRENT:"Current term window",FUTURE:"Future term window",ENDED:"Ended term"};
const date=(value:string|null)=>value?.slice(0,10)??"Not recorded";
function money(cents:number|null,currency:string|null){
  return cents!==null&&currency?new Intl.NumberFormat(undefined,{style:"currency",currency}).format(cents/100):"Not recorded";
}
export function ContractHistoryRecord({record,onOpenInvoices,onOpenActivity}:{record:SerializedClientContract;onOpenInvoices?:OpenInvoices;onOpenActivity?:OpenInvoices}){
  const label=record.planName+" · v"+record.planVersion+" · starts "+date(record.startsAt);
  return <details className="workspace-disclosure">
    <summary>{label} · {labels[record.status]??record.status}</summary>
    <dl>
      <div><dt>Recorded status</dt><dd>{labels[record.status]??record.status} · {termLabels[record.termState]}</dd></div>
      <div><dt>Contract starts (UTC)</dt><dd>{date(record.startsAt)}</dd></div>
      <div><dt>Contract ends (exclusive, UTC)</dt><dd>{record.endsAt?date(record.endsAt):"Open-ended"}</dd></div>
      <div><dt>Recorded activation (UTC)</dt><dd>{record.activatedAt?<time dateTime={record.activatedAt}>{date(record.activatedAt)}</time>:"Not recorded"}</dd></div>
      <div><dt>Last recorded base price</dt><dd>{money(record.baseAmountCents,record.currency)}{record.cadence&&" · "+record.cadence.toLowerCase()}</dd></div>
      <div><dt>Full-user seats</dt><dd>{record.includedFullUsers??"Not recorded"}</dd></div>
      <div><dt>Limited-user seats</dt><dd>{record.includedLimitedUsers??"Not recorded"}</dd></div>
      <div><dt>Laboratory sites</dt><dd>{record.includedSites??"Not recorded"}</dd></div>
      <div><dt>Storage allowance (GB)</dt><dd>{record.storageAllowanceGb??"Not recorded"}</dd></div>
    </dl>
    <h4>Recorded plan modules</h4>
    {record.contractedModules.length?<ul>{record.contractedModules.map(module=><li key={module.key}>{module.name}</li>)}</ul>:<p>No included modules recorded.</p>}
    {onOpenActivity&&<button type="button" onClick={event=>onOpenActivity({id:record.id,label},event.currentTarget)}>Review billing schedule and approved amendments</button>}
    {onOpenInvoices&&<button type="button" onClick={event=>onOpenInvoices({id:record.id,label},event.currentTarget)}>View financial history for this contract</button>}
  </details>;
}

const defaults={status:"ALL",start:"",end:""};
const endpoint="/api/billing/subscription/contracts";
export function ClientContractHistory({onOpenInvoices,onOpenActivity}:{onOpenInvoices?:OpenInvoices;onOpenActivity?:OpenInvoices}){
  const [opened,setOpened]=useState(false),[draft,setDraft]=useState(defaults),[applied,setApplied]=useState(defaults),[page,setPage]=useState(1);
  const [revision,setRevision]=useState(0),[result,setResult]=useState<{key:string;data:ContractHistory}|null>(null);
  const [error,setError]=useState<{key:string;message:string}|null>(null),[dateError,setDateError]=useState("");
  const [exporting,setExporting]=useState(false),[exportError,setExportError]=useState<{scope:string;message:string}|null>(null);
  const exportLock=useRef(false);
  const scope=new URLSearchParams({status:applied.status,...(applied.start?{start:applied.start}:{}),...(applied.end?{end:applied.end}:{})}).toString();
  const key=scope+"&page="+page+":"+revision;
  const data=result?.key===key?result.data:null,loadError=error?.key===key?error.message:"";
  useEffect(()=>{
    if(!opened)return;
    const controller=new AbortController();
    void fetch(endpoint+"?"+scope+"&page="+page,{cache:"no-store",signal:controller.signal}).then(async response=>{
      if(!response.ok)throw Error(response.status===403?"Billing access denied":"Unable to load contract history.");
      const body=(await response.json()).data as ContractHistory;
      verifyContractHistoryObservation(body,applied,page);
      if(controller.signal.aborted)return;
      const last=Math.min(10000,Math.max(1,Math.ceil(body.total/body.pageSize)));
      if(page>last){setPage(last);return;}
      setResult({key,data:body});setError(null);
    }).catch(problem=>{if(!controller.signal.aborted){setResult(null);setError({key,message:problem.message});}});
    return ()=>controller.abort();
  },[opened,scope,page,key,applied]);
  async function exportCsv(){
    if(exportLock.current||!data)return;exportLock.current=true;setExporting(true);setExportError(null);
    try{
      const response=await fetch(endpoint+"?"+scope+"&format=csv",{cache:"no-store"});
      if(!response.ok){const body=await response.json().catch(()=>null);throw Error(body?.error??"Unable to export contract history.");}
      if(!response.headers.get("content-type")?.startsWith("text/csv"))throw Error("Contract history CSV unavailable.");
      downloadCommercialCsvFile("trace-qms-subscription-contract-history.csv",await response.blob());
    }catch(problem){setExportError({scope:key,message:problem instanceof Error?problem.message:"Unable to export contract history."});}
    finally{exportLock.current=false;setExporting(false);}
  }
  return <details className="workspace-disclosure" onToggle={event=>{if(event.target!==event.currentTarget)return;const next=event.currentTarget.open;setOpened(next);if(next)setRevision(v=>v+1);}}>
    <summary>Subscription contract history</summary>
    {opened&&<div className="workspace-disclosure-content">
      <p>Review previously activated contracts and their last recorded terms, including activated amendments. Earlier unactivated proposals are excluded. Plan inclusion is not historical or current access, and recorded terms are not an invoice or reconstructed price history.</p>
      <form className="admin-form" onSubmit={event=>{
        event.preventDefault();if(exportLock.current)return;if(draft.start&&draft.end&&draft.start>draft.end){setDateError("Enter a through date on or after the from date.");return;}
        setDateError("");setApplied(draft);setPage(1);setRevision(r=>r+1);
      }}>
        <label>Recorded status<select value={draft.status} onChange={event=>setDraft({...draft,status:event.target.value})}>
          {Object.entries(labels).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select></label>
        <label>Contract start from (UTC)<input type="date" value={draft.start} max={draft.end||"9999-12-31"} onChange={event=>setDraft({...draft,start:event.target.value})}/></label>
        <label>Contract start through (UTC)<input type="date" value={draft.end} min={draft.start||"0001-01-01"} max="9999-12-31" onChange={event=>setDraft({...draft,end:event.target.value})}/></label>
        <button type="submit" disabled={exporting}>Apply filters</button>
        <button type="button" disabled={exporting} onClick={()=>{setDraft(defaults);setApplied(defaults);setPage(1);setRevision(r=>r+1);setDateError("");}}>Clear filters</button>
      </form>
      {dateError&&<p role="alert">{dateError}</p>}
      <div className="module-action-row">
        <button type="button" disabled={exporting||(!data&&!loadError)} onClick={()=>setRevision(v=>v+1)}>Refresh contract history</button>
        <button type="button" disabled={!data||exporting} onClick={()=>void exportCsv()}>{exporting?"Exporting…":"Export all matching contracts CSV"}</button>
      </div>
      {exportError?.scope===key&&<p role="alert">{exportError.message}</p>}
      {loadError?<p role="alert">{loadError}</p>:data?<>
        <p role="status">{data.total} matching contracts · Page {data.page} of {Math.min(10000,Math.max(1,Math.ceil(data.total/data.pageSize)))}</p>
        <p>Observed <time dateTime={data.observedAt}>{new Date(data.observedAt).toLocaleString(undefined,{timeZone:"UTC"})} UTC</time>.</p>
        {data.rows.length?data.rows.map(row=><ContractHistoryRecord key={row.id} record={row} onOpenInvoices={onOpenInvoices} onOpenActivity={onOpenActivity}/>):<p>No previously activated contracts match.</p>}
        <nav aria-label="Contract history pages"><button type="button" disabled={exporting||page<=1} onClick={()=>setPage(page-1)}>Previous</button>
          <button type="button" disabled={exporting||!data.hasMore||page>=10000} onClick={()=>setPage(page+1)}>Next</button></nav>
      </>:<p role="status">Loading contract history…</p>}
    </div>}
  </details>;
}
