"use client";
import {useEffect,useRef,useState} from "react";
import {billingRequestDetailQuery,verifyBillingRequestDetail,type BillingRequestDetail,type BillingRequestDetailTarget} from "@/lib/billing/client-support-request-detail";
const stateLabels={OPEN:"Open",ACKNOWLEDGED:"Acknowledged",CLOSED:"Closed"} as const;
const priorityLabels={LOW:"Low",NORMAL:"Normal",HIGH:"High"} as const;
function utc(value:string){return <time dateTime={value}>{new Date(value).toLocaleString(undefined,{timeZone:"UTC"})} UTC</time>;}
export function BillingRequestDetailContent({item}:{item:BillingRequestDetail}){
  return <>
    <div className="billing-request-detail-summary"><h3>{item.subject}</h3><span className="billing-request-status">{stateLabels[item.status]}</span></div>
    <dl className="billing-request-metadata">
      <div><dt>Request reference</dt><dd className="billing-request-reference">{item.id}</dd></div>
      <div><dt>Priority</dt><dd>{priorityLabels[item.priority]}</dd></div>
      {item.billingInvoice&&<div><dt>Invoice</dt><dd>{item.billingInvoice.number}</dd></div>}
      {item.billingTransaction&&<div><dt>{item.billingTransaction.kind==="receipt"?"Payment receipt":"Credit memo"}</dt><dd className="billing-request-reference">{item.billingTransaction.id}</dd></div>}
    </dl>
    <div><h4>Your original request</h4><p className="billing-request-message">{item.description}</p></div>
    <div><h4>Response from Trace Scientific</h4>{item.customerResolution?<p className="billing-request-message">{item.customerResolution}</p>:<p>No customer-facing response has been published yet.</p>}</div>
    <div><h4>Request history</h4><dl>
      <div><dt>Submitted</dt><dd>{utc(item.submittedAt)}</dd></div>
      {item.acknowledgedAt&&<div><dt>Acknowledged</dt><dd>{utc(item.acknowledgedAt)}</dd></div>}
      {item.closedAt&&<div><dt>Closed</dt><dd>{utc(item.closedAt)}</dd></div>}
    </dl></div>
  </>;
}
export function BillingRequestDetailDialog({target,onDismiss,onRefreshed}:{target:BillingRequestDetailTarget;onDismiss:()=>void;onRefreshed:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null),heading=useRef<HTMLHeadingElement>(null);
  const [revision,setRevision]=useState(0),[result,setResult]=useState<{key:string;item:BillingRequestDetail}|null>(null),
    [failure,setFailure]=useState<{key:string;message:string}|null>(null);
  const query=billingRequestDetailQuery(target),key=query+":"+revision;
  const item=result?.key===key?result.item:null,error=failure?.key===key?failure.message:"";
  useEffect(()=>{if(dialog.current&&!dialog.current.open){dialog.current.showModal();heading.current?.focus();}},[]);
  useEffect(()=>{
    const abort=new AbortController();
    fetch("/api/billing/requests?"+query,{cache:"no-store",credentials:"same-origin",signal:abort.signal}).then(async response=>{
      if(!response.ok)throw Error(response.status===401?"Sign in to view this request.":response.status===403?"Billing access denied.":response.status===404?"This request or its billing reference is unavailable.":"Unable to load billing request.");
      const payload:unknown=await response.json();
      if(abort.signal.aborted)return;
      const data=verifyBillingRequestDetail((payload as {data?:unknown})?.data,target);
      setResult({key,item:data});setFailure(null);
    }).catch(problem=>{if(!abort.signal.aborted){setResult(null);setFailure({key,message:problem instanceof Error?problem.message:"Unable to load billing request."});}});
    return ()=>abort.abort();
  },[key,query,target]);
  return <dialog ref={dialog} className="modal detail-modal acknowledgment-dialog billing-support-dialog" aria-labelledby="billing-request-detail-title"
    onCancel={event=>{event.preventDefault();onDismiss();}}>
    <div className="modal-head"><div><h2 ref={heading} id="billing-request-detail-title" tabIndex={-1}>Billing request details</h2><p>Review your submitted request and its current published response.</p></div><button type="button" onClick={onDismiss}>Close</button></div>
    <div className="detail-body">
      {error?<p role="alert" className="detail-error">{error}</p>:item?<BillingRequestDetailContent item={item}/>:<p role="status">Loading billing request…</p>}
      <div className="module-action-row"><button type="button" disabled={!item&&!error} onClick={()=>{setRevision(v=>v+1);onRefreshed();}}>{error?"Retry request":"Refresh request"}</button><button type="button" onClick={onDismiss}>Return to billing</button></div>
    </div>
  </dialog>;
}
