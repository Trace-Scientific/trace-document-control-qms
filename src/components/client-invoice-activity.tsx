"use client";

import {useEffect,useRef,useState} from "react";
import {downloadCommercialCsvFile} from "@/lib/platform/commercial-csv";
import {formatReceivablesAmount} from "@/lib/platform/receivables-aging";
import {billingHistoryPageCount} from "./client-billing-format";
import {activitySettlementTarget,invoiceActivityLabels,verifyInvoiceActivity,type InvoiceActivityView} from "./client-invoice-activity-observation";
import {ClientSettlementDetail,type SettlementTarget} from "./client-settlement-detail";

const money=(cents:string,currency:string)=>currency+" "+formatReceivablesAmount(cents);
type InvoiceTarget={id:string;invoiceNumber:string;currency:string};
export function InvoiceActivityReport({data,onOpen}:{data:InvoiceActivityView;onOpen:(target:SettlementTarget,trigger:HTMLButtonElement)=>void}){
  const {invoice}=data;
  return <>
    <p>Currently recorded effective-date movements · Observed <time dateTime={data.observedAt}>{data.observedAt}</time></p>
    <dl>
      <div><dt>Event balance</dt><dd>{money(data.eventBalanceCents,invoice.currency)}</dd></div>
      <div><dt>Current ledger balance</dt><dd>{money(invoice.currentBalanceCents,invoice.currency)}</dd></div>
      <div><dt>Difference</dt><dd>{money(data.differenceCents,invoice.currency)}</dd></div>
    </dl>
    {BigInt(data.differenceCents)!==0n&&<p role="alert">The event balance differs from the current ledger. Contact billing support for review.</p>}
    <p>Internal commercial ledger history; not confirmation of bank or processor settlement. Reversals retain the original transaction and show the compensating movement.</p>
    <div className="table-wrap"><table>
      <caption>{data.matchingEvents} recorded invoice events</caption>
      <thead><tr><th scope="col">Event</th><th scope="col">Effective (UTC)</th><th scope="col">Recorded (UTC)</th><th scope="col">Movement</th><th scope="col">Running balance</th></tr></thead>
      <tbody>{data.events.map(row=>{
        const target=activitySettlementTarget(row);
        return <tr key={row.id}>
          <th scope="row">{invoiceActivityLabels[row.kind]}{target&&<p><button type="button" className="link-button" onClick={event=>onOpen(target,event.currentTarget)}>{target.kind==="receipt"?"Open payment receipt":"Open credit memo"}</button></p>}</th>
          <td><time dateTime={row.effectiveAt}>{row.effectiveAt.replace("T"," ").replace(/\.\d{3}Z$/,"")}</time></td>
          <td><time dateTime={row.recordedAt}>{row.recordedAt.replace("T"," ").replace(/\.\d{3}Z$/,"")}</time></td>
          <td>{money(row.amountCents,row.currency)}</td><td>{money(row.runningBalanceCents,row.currency)}</td>
        </tr>;
      })}</tbody>
    </table></div>
  </>;
}
export function ClientInvoiceActivity({target,showSupportActions=true}:{target:InvoiceTarget;showSupportActions?:boolean}){
  const {id,invoiceNumber,currency}=target;
  const endpoint="/api/billing/invoices/"+encodeURIComponent(id)+"/activity";
  const [page,setPage]=useState(1),[revision,setRevision]=useState(0),[selected,setSelected]=useState<SettlementTarget|null>(null);
  const key=JSON.stringify([id,invoiceNumber,currency,page,revision]);
  const [result,setResult]=useState<{key:string;data?:InvoiceActivityView;error?:string}|null>(null);
  const data=result?.key===key?result.data:undefined,error=result?.key===key?result.error:undefined;
  const [exporting,setExporting]=useState(false),[exportError,setExportError]=useState<{key:string;message:string}|null>(null);
  const exportLock=useRef(false),returnFocus=useRef<HTMLButtonElement|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    fetch(endpoint+"?page="+page,{cache:"no-store",signal:controller.signal}).then(async response=>{
      if(!response.ok)throw Error(response.status===403?"Billing access denied.":response.status===404?"Invoice unavailable.":"Unable to load invoice activity.");
      const {data}=await response.json();
      return verifyInvoiceActivity(data,{id,invoiceNumber,currency},page);
    }).then(value=>{
      if(controller.signal.aborted)return;
      const last=Math.min(1000,billingHistoryPageCount(value.matchingEvents,value.pageSize));
      if(page>last){setPage(last);return;}
      setResult({key,data:value});
    }).catch(problem=>{if(!controller.signal.aborted)setResult({key,error:problem.message});});
    return ()=>controller.abort();
  },[endpoint,id,invoiceNumber,currency,page,key]);
  useEffect(()=>{if(!selected&&returnFocus.current){returnFocus.current.focus();returnFocus.current=null;}},[selected]);
  async function exportActivity(){
    if(!data||exportLock.current)return;
    exportLock.current=true;setExporting(true);setExportError(null);
    try{
      const response=await fetch(endpoint+"?format=csv",{cache:"no-store"});
      if(!response.ok)throw Error((await response.json().catch(()=>null))?.error??"Invoice activity export unavailable.");
      if(!response.headers.get("content-type")?.startsWith("text/csv"))throw Error("Invoice activity export unavailable.");
      downloadCommercialCsvFile("trace-qms-invoice-"+invoiceNumber+"-activity.csv",await response.blob());
    }catch(problem){setExportError({key,message:problem instanceof Error?problem.message:"Invoice activity export unavailable."});}
    finally{exportLock.current=false;setExporting(false);}
  }
  return <section aria-label="Invoice activity">
    <div hidden={Boolean(selected)}>
      <div className="module-action-row">
        <button type="button" disabled={!data&&!error} onClick={()=>setRevision(n=>n+1)}>Refresh activity</button>
        <button type="button" disabled={!data||exporting} onClick={()=>void exportActivity()}>{exporting?"Exporting…":"Export all invoice activity CSV"}</button>
      </div>
      {exportError?.key===key&&<p role="alert">{exportError.message}</p>}
      {error?<p role="alert">{error}</p>:!data?<p role="status">Loading invoice activity…</p>:<>
        <InvoiceActivityReport data={data} onOpen={(target,trigger)=>{returnFocus.current=trigger;setSelected(target);}}/>
        <p>Export recalculates the complete invoice ledger at download time.</p>
        {(page>1||data.hasMore)&&<nav aria-label="Invoice activity pages">
          <button type="button" disabled={page===1} onClick={()=>setPage(p=>p-1)}>Previous</button>
          <span> Page {page} of {Math.min(1000,billingHistoryPageCount(data.matchingEvents,data.pageSize))} </span>
          <button type="button" disabled={!data.hasMore||page>=1000} onClick={()=>setPage(p=>p+1)}>Next</button>
        </nav>}
        {data.hasMore&&page===1000&&<p>Additional recorded events are unavailable in this bounded view. Contact billing support.</p>}
      </>}
    </div>
    {selected&&<ClientSettlementDetail key={selected.kind+":"+selected.id} target={selected} returnLabel="Back to invoice activity" showSupportActions={showSupportActions} showRelatedInvoice={false} onReturn={()=>setSelected(null)}/>}
  </section>;
}
