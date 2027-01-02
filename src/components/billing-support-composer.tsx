"use client";
import {createContext,useCallback,useContext,useEffect,useRef,useState,type FormEvent,type ReactNode} from "react";
import type {BillingTransactionReference,HelpSupportBillingInvoice} from "@/lib/platform/help-support-request";
import {browserFamilyFromUserAgent,supportSubmissionBody,sendSupportSubmission} from "@/lib/help/support-submission";
import type {BillingRequestDetailTarget} from "@/lib/billing/client-support-request-detail";
import {BillingRequestDetailDialog} from "./client-billing-request-detail";
import {billingSupportLink,billingSupportSubject,billingTransactionSupportLink,type BillingSupportTopic} from "./client-billing-format";

export type BillingSupportTarget={
  topic?:BillingSupportTopic;
  invoice?:HelpSupportBillingInvoice;
  transaction?:BillingTransactionReference;
};
export function billingSupportTargetSubject(target:BillingSupportTarget){
  return target.transaction?target.transaction.kind==="receipt"?"Question about a payment receipt":"Question about a credit memo":
    billingSupportSubject(target.topic??null,target.invoice?.id??null);
}
export function billingSupportTargetLink(target:BillingSupportTarget){
  if(target.transaction&&target.invoice)return billingTransactionSupportLink(target.invoice.id,target.transaction);
  if(target.topic||target.invoice)return billingSupportLink(target.topic??"invoice-question",target.invoice?.id);
  return "/help?context=billing&tab=support";
}
type SupportContext={open:(target:BillingSupportTarget,origin:HTMLButtonElement)=>void;openDetail:(target:BillingRequestDetailTarget,origin:HTMLButtonElement)=>void;revision:number};
const BillingSupportContext=createContext<SupportContext|null>(null);

/** All customer billing entry points share one dialog, source focus and support history. */
export function BillingSupportProvider({children}:{children:ReactNode}){
  const [target,setTarget]=useState<BillingSupportTarget|null>(null),[detail,setDetail]=useState<BillingRequestDetailTarget|null>(null),[revision,setRevision]=useState(0);
  const source=useRef<HTMLButtonElement|null>(null),active=useRef(false);
  const open=useCallback((next:BillingSupportTarget,origin:HTMLButtonElement)=>{
    if(active.current||next.transaction&&!next.invoice)return;
    active.current=true;source.current=origin;setTarget(next);
  },[]);
  const openDetail=useCallback((next:BillingRequestDetailTarget,origin:HTMLButtonElement)=>{
    if(active.current||next.transaction&&!next.invoice)return;
    active.current=true;source.current=origin;setDetail(next);
  },[]);
  function dismiss(){
    setTarget(null);setDetail(null);active.current=false;
    const origin=source.current;source.current=null;
    requestAnimationFrame(()=>{if(origin?.isConnected)origin.focus();else document.getElementById("billing-center-heading")?.focus();});
  }
  return <BillingSupportContext.Provider value={{open,openDetail,revision}}>
    {children}
    {target&&<BillingSupportDialog target={target} onDismiss={dismiss} onConfirmed={()=>setRevision(value=>value+1)}
      onReviewConfirmed={id=>{setDetail({id,...(target.invoice?{invoice:target.invoice}:{}),...(target.transaction?{transaction:target.transaction}:{})});setTarget(null);}}/>}
    {detail&&<BillingRequestDetailDialog key={detail.id} target={detail} onDismiss={dismiss} onRefreshed={()=>setRevision(value=>value+1)}/>}
  </BillingSupportContext.Provider>;
}
export function useBillingSupportAvailable(){return useContext(BillingSupportContext)!==null;}
export function useBillingSupportRevision(){return useContext(BillingSupportContext)?.revision??0;}
export function BillingSupportAction({target,children}:{target:BillingSupportTarget;children:ReactNode}){
  const composer=useContext(BillingSupportContext);
  if(target.transaction&&!target.invoice)return null;
  return composer?<button type="button" className="link-button" onClick={event=>composer.open(target,event.currentTarget)}>{children}</button>:
    <a href={billingSupportTargetLink(target)}>{children}</a>;
}

export function BillingRequestDetailAction({target,children}:{target:BillingRequestDetailTarget;children:ReactNode}){
  const composer=useContext(BillingSupportContext);
  if(target.transaction&&!target.invoice)return null;
  return composer?<button type="button" className="link-button" onClick={event=>composer.openDetail(target,event.currentTarget)}>{children}</button>:
    <a href={"/help?"+new URLSearchParams({request:target.id})}>{children}</a>;
}

export function BillingSupportDialog({target,onDismiss,onConfirmed,onReviewConfirmed}:{target:BillingSupportTarget;onDismiss:()=>void;onConfirmed:()=>void;onReviewConfirmed?:(id:string)=>void}){
  const dialog=useRef<HTMLDialogElement>(null),heading=useRef<HTMLHeadingElement>(null),inFlight=useRef(false);
  const [subject,setSubject]=useState(()=>billingSupportTargetSubject(target)),[description,setDescription]=useState(""),[priority,setPriority]=useState("NORMAL");
  const [busy,setBusy]=useState(false),[pending,setPending]=useState<string|null>(null),[error,setError]=useState(""),[confirmed,setConfirmed]=useState<string|null>(null);
  const [recoveryChecked,setRecoveryChecked]=useState(false),[recoveryRequired,setRecoveryRequired]=useState(false);
  useEffect(()=>{if(dialog.current&&!dialog.current.open){dialog.current.showModal();heading.current?.focus();}},[]);
  useEffect(()=>{
    if(!busy&&!pending&&!recoveryRequired)return;
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue="";};
    window.addEventListener("beforeunload",warn);return()=>window.removeEventListener("beforeunload",warn);
  },[busy,pending,recoveryRequired]);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(inFlight.current||confirmed||(recoveryRequired&&!recoveryChecked)||target.transaction&&!target.invoice)return;
    inFlight.current=true;setBusy(true);setError("");setRecoveryChecked(false);setRecoveryRequired(false);
    let body=pending;
    try{
      if(!body)body=supportSubmissionBody({
        subject,description,priority,category:"BILLING",pageContext:"billing",browserFamily:browserFamilyFromUserAgent(navigator.userAgent),
        ...(target.invoice?{billingInvoiceId:target.invoice.id}:{}),...(target.transaction?{billingTransaction:target.transaction}:{}),
      },crypto.randomUUID());
      const result=await sendSupportSubmission(body);
      if(result.kind==="confirmed"){
        setPending(null);setRecoveryRequired(false);setConfirmed(result.id);onConfirmed();
      }else if(result.kind==="rejected"){
        setPending(null);setRecoveryRequired(Boolean(pending));setError(result.message+(pending?" Check My billing requests before resubmitting.":""));
      }else{
        setPending(body);setError("Submission could not be confirmed. Retry the same request or check your request history before closing.");
      }
    }catch{
      setPending(body);setError(body?"Submission could not be confirmed. Retry the same request.":"Support request delivery is unavailable. Try again.");
    }finally{inFlight.current=false;setBusy(false);}
  }
  const dismissAllowed=!busy&&(!(pending||recoveryRequired)||recoveryChecked);
  function dismiss(){if(dismissAllowed)onDismiss();}
  return <dialog ref={dialog} className="modal detail-modal acknowledgment-dialog billing-support-dialog" aria-labelledby="billing-support-dialog-title"
    onCancel={event=>{event.preventDefault();dismiss();}}>
    <div className="modal-head"><div><h2 ref={heading} id="billing-support-dialog-title" tabIndex={-1}>Billing request</h2><p>Contact Trace Scientific support without leaving the Billing Center.</p></div>
      <button type="button" onClick={dismiss} disabled={!dismissAllowed} aria-label="Close billing request">Close</button></div>
    <div className="detail-body">
      {target.invoice&&<div className="notice"><strong>Invoice {target.invoice.number}</strong>{target.transaction&&<p>{target.transaction.kind==="receipt"?"Payment receipt":"Credit memo"} · {target.transaction.id}</p>}<p>This verified reference will be included in your request.</p></div>}
      {confirmed?<div className="notice" role="status"><strong>Billing request submitted successfully.</strong><p>Request {confirmed.slice(0,8)}</p>
        <p>{onReviewConfirmed?<button type="button" className="link-button" onClick={()=>onReviewConfirmed(confirmed)}>View submitted request</button>:<a href={"/help?"+new URLSearchParams({request:confirmed})} target="_blank" rel="noopener">View submitted request (new tab)</a>}</p><button type="button" onClick={dismiss}>Return to billing</button></div>:<>
        <p>Do not include passwords, card or bank details, patient information, controlled documents or other regulated record data.</p>
        {error&&<p className="detail-error" role="alert">{error}</p>}
        <form className="approval-box billing-support-form" onSubmit={submit}>
          <fieldset disabled={busy||pending!==null}>
            <label>Priority<select value={priority} onChange={event=>setPriority(event.target.value)}><option value="LOW">Low</option><option value="NORMAL">Normal</option><option value="HIGH">High</option></select></label>
            <label>Subject<input value={subject} onChange={event=>setSubject(event.target.value)} minLength={3} maxLength={200} required/></label>
            <label>Description<textarea value={description} onChange={event=>setDescription(event.target.value)} minLength={10} maxLength={4000} rows={5} required/></label>
          </fieldset>
          <p className="folder-count-note">Included diagnostic context: billing workspace and browser family only.</p>
          <button type="submit" disabled={busy||(recoveryRequired&&!recoveryChecked)}>{busy?"Submitting…":pending?"Retry same request":"Submit billing request"}</button>
        </form>
        {(pending||recoveryRequired)&&<div className="notice"><p>{pending?"The exact submission is retained in this open dialog. Retrying will not create a duplicate request.":"The retry was rejected after an uncertain response. Check your history before starting a new request."}</p>
          <p><a href="/help?context=billing&tab=history" target="_blank" rel="noopener">Check My support requests (new tab)</a></p>
          <label><input type="checkbox" checked={recoveryChecked} disabled={busy} onChange={event=>setRecoveryChecked(event.target.checked)}/> {pending?"I checked request history and understand closing discards this retry reference.":"I checked request history and understand another submission starts a new request."}</label>
        </div>}
      </>}
    </div>
  </dialog>;
}
