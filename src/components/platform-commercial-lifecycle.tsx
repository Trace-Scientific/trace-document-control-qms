"use client";

import { useEffect, useState } from "react";
import type { CommercialLifecycleReport } from "@/lib/platform/commercial-lifecycle";
import { downloadCommercialCsvFile } from "@/lib/platform/commercial-csv";

export function PlatformCommercialLifecycle({ customerAccountId, revision, onReview, onPrepare }: {
  customerAccountId?: string; revision: string;
  onReview: (customerId:string, contractId:string) => void;
  onPrepare?: (customerId:string, contractId:string, replacementId:string|null) => void;
}) {
  const [view,setView]=useState(customerAccountId?"all":"attention");
  const [horizon,setHorizon]=useState("90");
  const [page,setPage]=useState(1);
  const [refresh,setRefresh]=useState(0);
  const [report,setReport]=useState<CommercialLifecycleReport|null>(null);
  const [error,setError]=useState("");
  const [downloading,setDownloading]=useState(false);
  const base=new URLSearchParams({view,horizon,...(customerAccountId?{customerAccountId}:{})}).toString();
  const query=base+"&page="+page;
  const key=query+":"+revision+":"+refresh;
  const [loadedKey,setLoadedKey]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    void (async()=>{
      try {
        const response=await fetch("/api/platform/subscriptions/lifecycle?"+query,{cache:"no-store",signal:controller.signal});
        const body=await response.json();
        if(!response.ok)throw new Error(body.error??"Unable to load commercial lifecycle");
        if(!controller.signal.aborted){setError("");setReport(body.data);setLoadedKey(key);}
      } catch(error) {
        if(!controller.signal.aborted){setReport(null);setError(error instanceof Error?error.message:"Unable to load commercial lifecycle");setLoadedKey(key);}
      }
    })();
    return ()=>controller.abort();
  },[query,key]);
  const current=loadedKey===key?report:null;
  async function download() {
    setDownloading(true);setError("");
    try {
      const response=await fetch("/api/platform/subscriptions/lifecycle?"+base+"&format=csv",{cache:"no-store"});
      if(!response.ok)throw new Error((await response.json()).error??"Unable to download lifecycle CSV");
      downloadCommercialCsvFile("trace-qms-commercial-lifecycle.csv",await response.blob());
    } catch(error) {setError(error instanceof Error?error.message:"Unable to download lifecycle CSV");}
    finally{setDownloading(false);}
  }
  const date=(value:Date|null)=>value?new Date(value).toISOString().slice(0,10):"—";
  return <section aria-label="Commercial lifecycle follow-up">
    <h4>Renewals and account follow-up</h4>
    <label>View <select value={view} onChange={event=>{setView(event.target.value);setPage(1);}}>
      <option value="attention">Needs attention</option><option value="renewal">Renewal follow-up</option><option value="all">All commercial accounts</option>
    </select></label>
    <label>Renewal horizon <select value={horizon} onChange={event=>{setHorizon(event.target.value);setPage(1);}}>
      <option value="30">Next 30 days</option><option value="60">Next 60 days</option><option value="90">Next 90 days</option>
    </select></label>
    <button type="button" onClick={()=>{setPage(1);setRefresh(n=>n+1);}}>Refresh follow-up</button>
    <button type="button" disabled={!current||downloading} onClick={()=>void download()}>{downloading?"Downloading…":"Download audited lifecycle CSV"}</button>
    {error&&loadedKey===key&&<p role="alert">{error}</p>}
    {loadedKey!==key&&<p role="status">Loading commercial follow-up…</p>}
    {current&&<>
      <p>As of {new Date(current.asOf).toLocaleString()} · {current.accounts} accounts · {current.attention} need attention · {current.renewal} renewal reviews</p>
      {current.expiringAnnualBase.map(value=><p key={value.currency}>Expiring annualized base: {value.currency} {(BigInt(value.cents)/100n).toLocaleString()}.{(BigInt(value.cents)%100n).toString().padStart(2,"0")}</p>)}
      {!!current.excluded&&<p>{current.excluded} otherwise eligible terms lack supported price or cadence.</p>}
      <p>Annualized value is not forecast revenue. Contract baseline seats do not reflect subsequent amendments. Accounting counts are local sandbox records, not a QuickBooks connection or synchronization check.</p>
      {!current.total&&<p>No accounts match this view.</p>}
      {current.rows.map(row=><article key={row.customerAccountId}>
        <h5>{row.displayName} · {row.accountCode}</h5>
        <p>{row.accountStatus} · {row.planName??"No unambiguous current or ended contract"} · Term end (UTC): {date(row.endsAt)} · Account reminder (UTC): {date(row.renewalAt)}</p>
        <p>{row.renewalAction}{row.successorStatus&&" · Successor: "+row.successorStatus}</p>
        <p>{row.pendingCount} pending ({row.pendingDue} starts reached) · {row.scheduledCount} scheduled active · {row.primaryContact?"Primary contact recorded":"Primary contact not recorded"}</p>
        <p>Full seats occupied: {row.occupiedFullSeats??"—"} · Contract baseline: {row.baseSeats??"—"}</p>
        <p>QuickBooks sandbox: {row.sandboxCustomerMaps} customer mappings · {row.sandboxMappedInvoices}/{row.issuedInvoices} currently issued invoices mapped in at least one sandbox · {row.exportReviewJobs} customer/invoice export jobs to review</p>
        {!!row.flags.length&&<p>{row.flags.join(" · ")}</p>}
        {row.contractId&&<button type="button" onClick={()=>onReview(row.customerAccountId,row.contractId!)}>Review subscription</button>}
        {row.contractId&&onPrepare&&["Prepare approved renewal","Prepare approved replacement"].includes(row.renewalAction)&&
          <button type="button" onClick={()=>onPrepare(row.customerAccountId,row.contractId!,row.successorId)}>{row.successorId?"Prepare replacement":"Prepare renewal"}</button>}
      </article>)}
      {(current.total>current.pageSize||page>1)&&<div>
        <button type="button" disabled={page===1} onClick={()=>setPage(n=>n-1)}>Previous</button>
        <span> Page {page} of {Math.max(1,Math.ceil(current.total/current.pageSize))} </span>
        <button type="button" disabled={page*current.pageSize>=current.total} onClick={()=>setPage(n=>n+1)}>Next</button>
      </div>}
    </>}
  </section>;
}
