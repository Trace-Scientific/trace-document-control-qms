"use client";

import {useEffect,useRef,useState} from "react";
import type {ClientSchedulePeriod,ClientScheduleResult} from "@/lib/billing/client-contract-schedule";
import type {ContractHistoryTarget} from "./client-contract-history";
import {billingInvoiceLink} from "./client-billing-format";
import {downloadCommercialCsvFile} from "@/lib/platform/commercial-csv";

type InvoiceOpener=(id:string,number:string,trigger:HTMLButtonElement,contract:ContractHistoryTarget)=>void;
const defaults={window:"ALL",invoices:"ALL",start:"",end:""};
const windows={ALL:"All period windows",CURRENT_FUTURE:"Current and future period windows",ENDED:"Ended period windows"};
const invoiceStates={ALL:"All periods",WITH_HISTORY:"With issued invoice history",WITHOUT_HISTORY:"Without issued invoice history"};
const terms={CURRENT:"Current window",FUTURE:"Future window",ENDED:"Ended window"};
const date=(value:string)=>value.slice(0,10)+(value.slice(11,23)==="00:00:00.000"?"":" "+value.slice(11,19));
export function ContractScheduleTable({rows,contract,onOpenInvoice,currentInvoiceId}:{rows:ClientSchedulePeriod[];contract:ContractHistoryTarget;onOpenInvoice?:InvoiceOpener;currentInvoiceId?:string}){
  return <div className="table-wrap"><table aria-label="Recorded contract billing periods">
    <thead><tr><th scope="col">Period (UTC, end exclusive)</th><th scope="col">Scheduled date (UTC)</th><th scope="col">Calculated base amount</th><th scope="col">Issued invoice history</th></tr></thead>
    <tbody>{rows.map(row=><tr key={row.startsAt}>
      <th scope="row"><time dateTime={row.startsAt}>{date(row.startsAt)}</time> – <time dateTime={row.endsAt}>{date(row.endsAt)}</time><div>{terms[row.termState]}</div></th>
      <td><time dateTime={row.scheduledAt}>{date(row.scheduledAt)}</time></td>
      <td>{row.calculatedBaseAmountCents===null?"Requires review":new Intl.NumberFormat(undefined,{style:"currency",currency:row.currency}).format(row.calculatedBaseAmountCents/100)}</td>
      <td>{row.issuedInvoices.length?<ul>{row.issuedInvoices.map(invoice=><li key={invoice.id}>
        {invoice.id===currentInvoiceId?<span aria-current="true">Invoice {invoice.invoiceNumber} (current invoice)</span>
          :onOpenInvoice?<button type="button" className="link-button" onClick={event=>onOpenInvoice(invoice.id,invoice.invoiceNumber,event.currentTarget,contract)}>Invoice {invoice.invoiceNumber}</button>
          :currentInvoiceId?<a href={billingInvoiceLink(invoice.id)} target="_blank" rel="noopener">Invoice {invoice.invoiceNumber} (opens in a new tab)</a>:<>Invoice {invoice.invoiceNumber}</>}
        {" · "}{invoice.status==="VOIDED"?"Voided after issue":"Issued"}{invoice.coverage==="OVERLAPS"&&<div>Overlaps: {date(invoice.startsAt)} – {date(invoice.endsAt)} UTC</div>}
      </li>)}</ul>:<span>No issued invoice recorded</span>}</td>
    </tr>)}</tbody>
  </table></div>;
}

export function validateContractScheduleObservation(value:unknown,contractId:string,page:number):ClientScheduleResult{
  const body=value as ClientScheduleResult|null;
  if(!body||body.contract?.id!==contractId||body.page!==page||body.pageSize!==25||
    !Array.isArray(body.rows)||body.rows.length>body.pageSize||!Number.isSafeInteger(body.total)||body.total<0||
    !Number.isSafeInteger(body.periodCount)||body.periodCount<body.total||typeof body.hasMore!=="boolean"||
    typeof body.observedAt!=="string"||!Number.isFinite(Date.parse(body.observedAt)))
    throw Error("Contract schedule does not match the selected contract and page.");
  return body;
}

export function ClientContractSchedule({contract,onOpenInvoice,currentInvoiceId}:{contract:ContractHistoryTarget;onOpenInvoice?:InvoiceOpener;currentInvoiceId?:string}){
  const [draft,setDraft]=useState(defaults),[applied,setApplied]=useState(defaults),[page,setPage]=useState(1),[revision,setRevision]=useState(0);
  const [result,setResult]=useState<{key:string;data:ClientScheduleResult}|null>(null),[failure,setFailure]=useState<{key:string;message:string}|null>(null);
  const [dateError,setDateError]=useState(""),[exporting,setExporting]=useState(false),[exportError,setExportError]=useState<{scope:string;message:string}|null>(null);
  const exportLock=useRef(false);
  const scope=new URLSearchParams({window:applied.window,invoices:applied.invoices,...(applied.start?{start:applied.start}:{}),...(applied.end?{end:applied.end}:{})}).toString();
  const endpoint="/api/billing/subscription/contracts/"+encodeURIComponent(contract.id)+"/schedule";
  const key=endpoint+"?"+scope+"&page="+page+":"+revision,data=result?.key===key?result.data:null,error=failure?.key===key?failure.message:"";
  useEffect(()=>{
    const controller=new AbortController();
    void fetch(endpoint+"?"+scope+"&page="+page,{cache:"no-store",signal:controller.signal}).then(async response=>{
      if(!response.ok)throw Error(response.status===403?"Billing access denied.":response.status===404?"Contract unavailable.":"Unable to load contract billing schedule.");
      const body=validateContractScheduleObservation((await response.json()).data,contract.id,page);
      if(controller.signal.aborted)return;
      const last=Math.min(5,Math.max(1,Math.ceil(body.total/body.pageSize)));
      if(page>last){setPage(last);return;}
      setResult({key,data:body});setFailure(null);
    }).catch(problem=>{if(!controller.signal.aborted){setFailure({key,message:problem.message});setResult(null);}});
    return()=>controller.abort();
  },[endpoint,scope,page,key,contract.id]);
  async function exportCsv(){
    if(exportLock.current||!data)return;exportLock.current=true;setExporting(true);setExportError(null);
    try{
      const response=await fetch(endpoint+"?"+scope+"&format=csv",{cache:"no-store"});
      if(!response.ok){const body=await response.json().catch(()=>null);throw Error(body?.error??"Unable to export schedule.");}
      if(!response.headers.get("content-type")?.startsWith("text/csv"))throw Error("Schedule CSV unavailable.");
      downloadCommercialCsvFile("trace-qms-contract-billing-schedule.csv",await response.blob());
    }catch(problem){setExportError({scope,message:problem instanceof Error?problem.message:"Unable to export schedule."});}
    finally{exportLock.current=false;setExporting(false);}
  }
  return <section aria-label="Contract billing schedule">
    <h4>Recorded billing schedule</h4>
    <p>Periods are calculated from the last recorded contract terms and applicable approved, activated seat amendments. These are not invoices, payment due dates, charge commitments or a historical price reconstruction. Open the issued invoice for the actual amounts and due date.</p>
    <form className="admin-form" onSubmit={event=>{
      event.preventDefault();if(draft.start&&draft.end&&draft.start>draft.end){setDateError("Enter a through date on or after the from date.");return;}
      setDateError("");setApplied(draft);setPage(1);
    }}>
      <label>Period window<select value={draft.window} onChange={event=>setDraft({...draft,window:event.target.value})}>
        {Object.entries(windows).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
      <label>Invoice history<select value={draft.invoices} onChange={event=>setDraft({...draft,invoices:event.target.value})}>
        {Object.entries(invoiceStates).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
      <label>Period start from (UTC)<input type="date" value={draft.start} max={draft.end||"9999-12-31"} onChange={event=>setDraft({...draft,start:event.target.value})}/></label>
      <label>Period start through (UTC)<input type="date" value={draft.end} min={draft.start||"0001-01-01"} max="9999-12-31" onChange={event=>setDraft({...draft,end:event.target.value})}/></label>
      <button type="submit">Apply schedule filters</button>
      <button type="button" onClick={()=>{setDraft(defaults);setApplied(defaults);setPage(1);setDateError("");}}>Clear filters</button>
    </form>
    {dateError&&<p role="alert">{dateError}</p>}
    <div className="module-action-row">
      <button type="button" disabled={!data&&!error} onClick={()=>setRevision(r=>r+1)}>Refresh billing schedule</button>
      <button type="button" disabled={!data||exporting} onClick={()=>void exportCsv()}>{exporting?"Exporting…":"Export matching schedule CSV"}</button>
    </div>
    {exportError?.scope===scope&&<p role="alert">{exportError.message}</p>}
    {error?<p role="alert">{error}</p>:data?<>
      <p>Recorded contract status: {data.contract.status} · Observed <time dateTime={data.observedAt}>{new Date(data.observedAt).toLocaleString(undefined,{timeZone:"UTC"})} UTC</time>.</p>
      {!data.complete&&<p role="status">Schedule is incomplete: {data.reason??"Terms require review"}.</p>}
      {data.contract.status!=="ACTIVE"&&<p>Recorded periods for a non-active contract do not indicate future billing.</p>}
      <p role="status">{data.total} matching periods out of {data.periodCount} calculated · Page {data.page} of {Math.max(1,Math.ceil(data.total/data.pageSize))}</p>
      {data.rows.length?<ContractScheduleTable rows={data.rows} contract={contract} onOpenInvoice={onOpenInvoice} currentInvoiceId={currentInvoiceId}/>:<p>{data.periodCount?"No recorded periods match these filters.":"No calculable billing schedule is currently recorded."}</p>}
      <p>Only previously issued invoices are listed. An empty invoice reference does not establish whether a charge is due.</p>
      {data.periodCount>0&&<nav aria-label="Billing schedule pages"><button type="button" disabled={page===1} onClick={()=>setPage(page-1)}>Previous page</button>
        <button type="button" disabled={!data.hasMore||page>=5} onClick={()=>setPage(page+1)}>Next page</button></nav>}
    </>:<p role="status">Loading contract schedule…</p>}
  </section>;
}
