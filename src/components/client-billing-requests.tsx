"use client";

import {useEffect,useState,type FormEvent} from "react";
import type { BillingTransactionReference,HelpSupportBillingInvoice,HelpSupportRequestHistoryRecord } from "@/lib/platform/help-support-request";
import {billingRequestMatchCount,billingRequestPageCount,billingRequestQuery,billingRequestStatuses,type BillingRequestCounts,type BillingRequestFilter,type BillingRequestStatus} from "@/lib/billing/client-support-requests";
import {verifyBillingRequestObservation} from "./billing-observations";
import type { SettlementOpener } from "./client-settlement-detail";
import {BillingSupportAction,BillingRequestDetailAction,useBillingSupportAvailable,useBillingSupportRevision} from "./billing-support-composer";
import {billingTransactionLink} from "./client-billing-format";

type RequestRow=Omit<HelpSupportRequestHistoryRecord,"submittedAt"|"acknowledgedAt"|"closedAt">&{
  submittedAt:string;acknowledgedAt:string|null;closedAt:string|null;
};
type RequestPage={items:RequestRow[];counts:BillingRequestCounts;matched:number;page:number;pageSize:number;invoice:HelpSupportBillingInvoice|null;transaction:BillingTransactionReference|null;filters:{status:BillingRequestStatus;search:string}};
type InvoiceOpener=(id:string,number:string,origin:HTMLButtonElement)=>void;
const statusLabels:Record<BillingRequestStatus,string>={ALL:"All requests",ACTIVE:"Awaiting resolution",OPEN:"Open",ACKNOWLEDGED:"Acknowledged",CLOSED:"Closed"};
const initialFilter:BillingRequestFilter={status:"ALL",search:"",page:1};
function timestamp(value:string){
  return <time dateTime={value}>{new Date(value).toLocaleString(undefined,{timeZone:"UTC"})} UTC</time>;
}

/** Same requester-owned records and published responses as Help Center.
 * Invoice navigation is optional and always uses an already verified invoice. */
export function BillingRequestsTable({items,onOpenInvoice,onOpenSettlement,invoiceScoped=false,transactionScoped=false}:{items:RequestRow[];onOpenInvoice?:InvoiceOpener;onOpenSettlement?:SettlementOpener;invoiceScoped?:boolean;transactionScoped?:boolean}){
  const showInvoice=!invoiceScoped&&Boolean(onOpenInvoice);
  const detailInPlace=useBillingSupportAvailable();
  return <div className="table-wrap"><table>
    <thead><tr><th>Request</th><th>Status</th>{showInvoice&&<th>Invoice</th>}<th>Submitted (UTC)</th><th>Latest update (UTC)</th></tr></thead>
    <tbody>{items.map(item=><tr key={item.id}>
      <td><strong>{item.subject}</strong><p>{item.priority==="HIGH"?"High priority":item.priority==="LOW"?"Low priority":"Normal priority"} · {item.id.slice(0,8)}</p>
        <BillingRequestDetailAction target={{id:item.id,...(item.billingInvoice?{invoice:item.billingInvoice}:{}),...(item.billingTransaction?{transaction:item.billingTransaction}:{})}}>Open request</BillingRequestDetailAction>
        {!transactionScoped&&(showInvoice||invoiceScoped)&&item.billingInvoice&&item.billingTransaction&&<p>
          {onOpenSettlement?<button type="button" className="link-button" onClick={event=>onOpenSettlement({...item.billingTransaction!,invoiceId:item.billingInvoice!.id,invoiceNumber:item.billingInvoice!.number},event.currentTarget)}>
            Open linked {item.billingTransaction.kind==="receipt"?"payment receipt":"credit memo"}</button>:
            <a href={billingTransactionLink(item.billingTransaction.kind,item.billingTransaction.id)}>Open linked {item.billingTransaction.kind==="receipt"?"payment receipt":"credit memo"}</a>}
        </p>}
        {item.customerResolution&&(detailInPlace?<p>Response available</p>:<details className="workspace-disclosure"><summary>View published response</summary><p style={{whiteSpace:"pre-wrap"}}>{item.customerResolution}</p></details>)}
      </td>
      <td>{statusLabels[item.status]}</td>
      {showInvoice&&<td>{item.billingInvoice&&onOpenInvoice?<button type="button" className="link-button"
        onClick={event=>onOpenInvoice(item.billingInvoice!.id,item.billingInvoice!.number,event.currentTarget)}>{item.billingInvoice.number}</button>:"—"}</td>}
      <td>{timestamp(item.submittedAt)}</td><td>{item.closedAt?timestamp(item.closedAt):item.acknowledgedAt?timestamp(item.acknowledgedAt):"—"}</td>
    </tr>)}</tbody>
  </table></div>;
}

export function ClientBillingRequestsPanel({invoiceId,transaction,canReadInvoices,visible=true,onOpenInvoice,onOpenSettlement,showNewRequest=true}:{invoiceId?:string;transaction?:BillingTransactionReference;canReadInvoices:boolean;visible?:boolean;onOpenInvoice?:InvoiceOpener;onOpenSettlement?:SettlementOpener;showNewRequest?:boolean}){
  const supportRevision=useBillingSupportRevision();
  const [filter,setFilter]=useState(initialFilter),[draft,setDraft]=useState(""),[revision,setRevision]=useState(0);
  const [result,setResult]=useState<{key:string;data:RequestPage}|null>(null);
  const [failure,setFailure]=useState<{key:string;message:string}|null>(null);
  const transactionKind=transaction?.kind,transactionId=transaction?.id;
  const query=billingRequestQuery(filter,invoiceId,transaction),key=query+":"+canReadInvoices+":"+revision+":"+supportRevision;
  const data=result?.key===key?result.data:null,error=failure?.key===key?failure.message:"";
  useEffect(()=>{
    if(!visible)return;
    const controller=new AbortController();
    fetch("/api/billing/requests?"+query,{cache:"no-store",signal:controller.signal}).then(async response=>{
      if(!response.ok)throw Error(response.status===403?"Billing access denied.":response.status===404?"Invoice or transaction unavailable.":response.status===401?"Sign in to view billing requests.":"Unable to load billing requests.");
      const {data:page}=await response.json() as {data:RequestPage};
      if(controller.signal.aborted)return;
      verifyBillingRequestObservation(page,filter,canReadInvoices,invoiceId,transactionKind&&transactionId?{kind:transactionKind,id:transactionId}:undefined);
      const last=billingRequestPageCount(page.matched);
      if(page.page>last){setFilter(current=>({...current,page:last}));return;}
      setResult({key,data:page});setFailure(null);
    }).catch(problem=>{if(!controller.signal.aborted){setFailure({key,message:problem.message});setResult(null);}});
    return ()=>controller.abort();
  },[visible,query,key,filter,canReadInvoices,invoiceId,transactionKind,transactionId]);
  function changeStatus(status:BillingRequestStatus){setFilter(current=>({...current,status,page:1}));setRevision(r=>r+1);}
  function search(event:FormEvent<HTMLFormElement>){event.preventDefault();setFilter(current=>({...current,search:draft.trim(),page:1}));setRevision(r=>r+1);}
  const canSubmit=invoiceId?Boolean(data?.invoice?.id===invoiceId&&(!transaction||(data.transaction?.id===transaction.id&&data.transaction.kind===transaction.kind))):!transaction;
  const scopeLabel=transaction?("Requests for this "+(transaction.kind==="receipt"?"payment receipt":"credit memo")):invoiceId?"Requests for this invoice":"My billing requests";
  return <section aria-label={scopeLabel}>
    {!invoiceId&&<h2>My billing requests</h2>}
    {invoiceId&&data?.invoice&&<p>{transaction?scopeLabel+" · Invoice ":"Requests for invoice "}{data.invoice.number}</p>}
    <p>Track requests you submitted and responses published by Trace Scientific.</p>
    <div className="module-action-row">
      {showNewRequest&&canSubmit&&<BillingSupportAction target={data?.invoice?{invoice:data.invoice,...(data.transaction?{transaction:data.transaction}:{}),topic:"invoice-question"}:{}}>New billing request</BillingSupportAction>}
      <button type="button" disabled={!data&&!error} onClick={()=>setRevision(r=>r+1)}>Refresh requests</button>
    </div>
    {data&&<p aria-label="Billing request counts">Awaiting resolution: {billingRequestMatchCount(data.counts,"ACTIVE")} · Open: {data.counts.open} · Acknowledged: {data.counts.acknowledged} · Closed: {data.counts.closed}</p>}
    <form className="admin-form" onSubmit={search}>
      <label>Status<select value={filter.status} onChange={event=>changeStatus(event.target.value as BillingRequestStatus)}>
        {billingRequestStatuses.map(status=><option key={status} value={status}>{statusLabels[status]}</option>)}
      </select></label>
      <label>Search requests<input type="search" value={draft} placeholder={canReadInvoices&&!invoiceId?"Subject, request, invoice or transaction ID":"Subject or request reference"}
        maxLength={200} onChange={event=>setDraft(event.target.value)} /></label>
      <button type="submit">Search</button>
      <button type="button" disabled={!filter.search&&!draft&&filter.status==="ALL"} onClick={()=>{setDraft("");setFilter(initialFilter);setRevision(r=>r+1);}}>Clear filters</button>
    </form>
    {filter.search&&<p>Search: {filter.search}</p>}
    {error?<p role="alert">{error}</p>:!data?<p role="status">Loading billing requests…</p>:<>
      <p role="status">{data.matched} matching {data.matched===1?"request":"requests"}</p>
      {data.items.length?<BillingRequestsTable items={data.items} invoiceScoped={Boolean(invoiceId)} transactionScoped={Boolean(transaction)} onOpenInvoice={canReadInvoices?onOpenInvoice:undefined} onOpenSettlement={canReadInvoices?onOpenSettlement:undefined}/>:<p>No billing requests match these filters.</p>}
      {(data.page>1||data.matched>data.pageSize)&&<nav aria-label="Billing request pages">
        <button type="button" disabled={data.page===1} onClick={()=>setFilter(current=>({...current,page:current.page-1}))}>Previous</button>
        <span> Page {data.page} of {billingRequestPageCount(data.matched)} </span>
        <button type="button" disabled={data.page>=billingRequestPageCount(data.matched)} onClick={()=>setFilter(current=>({...current,page:current.page+1}))}>Next</button>
      </nav>}
    </>}
  </section>;
}
