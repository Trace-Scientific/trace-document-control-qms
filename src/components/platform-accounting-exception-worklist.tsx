"use client";

import { useEffect, useRef, useState } from "react";
import type { AccountingCaseIntent } from "@/lib/platform/quickbooks-financial-controls";
import { AccountingFinancialControls } from "./platform-accounting-financial-controls";
import { AccountingCasePanel } from "./platform-accounting-cases";
import type { CaseScope } from "@/lib/platform/quickbooks-exception-cases";
import type { AccountingWorklist } from "@/lib/platform/quickbooks-accounting-worklist";
import { downloadCommercialCsvFile } from "@/lib/platform/commercial-csv";

const endpoint="/api/platform/accounting/quickbooks/worklist";
const date=(value:Date|null)=>value?new Date(value).toLocaleString():"—";
const label=(value:string)=>value.replaceAll("_"," ").toLowerCase();

export function AccountingExceptionWorklist({connectionId,customerAccountId,disabled,canManage,onOpenComparison,onOpenInvoice,active,version,onBlocked,onChanged}:{
  connectionId:string;customerAccountId?:string;disabled:boolean;canManage:boolean;active:boolean;version:number;onBlocked:(blocked:boolean)=>void;onChanged:()=>void;
  onOpenComparison:(customerId:string,comparisonId:string)=>void;
  onOpenInvoice:(id:string,button:HTMLButtonElement,refresh:()=>void)=>void;
}) {
  const [selectedCase,setSelectedCase]=useState<CaseScope|null>(null);
  const [caseIntent,setCaseIntent]=useState<AccountingCaseIntent|undefined>();
  const [queue,setQueue]=useState<"sources"|"assigned">("sources");
  const [caseBlocked,setCaseBlocked]=useState(false);
  useEffect(()=>{onBlocked(caseBlocked);return()=>onBlocked(false);},[caseBlocked,onBlocked]);
  const caseAnchor=useRef<HTMLDivElement>(null);
  function openCase(s:CaseScope,intent?:AccountingCaseIntent){if(caseBlocked)return;setCaseIntent(intent);setSelectedCase(s);}
  useEffect(()=>{if(selectedCase)caseAnchor.current?.focus();},[selectedCase]);
  const [view,setView]=useState("unassigned");
  const [kind,setKind]=useState("all");
  const [page,setPage]=useState(1);
  const [refresh,setRefresh]=useState(0);
  const [loaded,setLoaded]=useState("");
  const [report,setReport]=useState<AccountingWorklist|null>(null);
  const [error,setError]=useState("");
  const [downloading,setDownloading]=useState(false);
  const base=new URLSearchParams({connectionId,view,kind,...(customerAccountId?{customerAccountId}:{})}).toString();
  const query=base+"&page="+page;
  const key=query+":"+refresh+":"+version;
  const current=loaded===key?report:null;
  useEffect(()=>{
    if(!active||queue!=="sources")return;
    const controller=new AbortController();
    void (async()=>{
      try{
        const response=await fetch(endpoint+"?"+query,{cache:"no-store",signal:controller.signal});
        const body=await response.json();
        if(!response.ok)throw new Error(body.error??"Worklist unavailable");
        if(!controller.signal.aborted){setReport(body.data);setLoaded(key);setError("");}
      }catch(error){if(!controller.signal.aborted){setReport(null);setLoaded(key);setError(error instanceof Error?error.message:"Worklist unavailable");}}
    })();
    return()=>controller.abort();
  },[active,queue,query,key]);
  async function download(){
    setDownloading(true);setError("");
    try{
      const response=await fetch(endpoint+"?"+base+"&format=csv",{cache:"no-store"});
      if(!response.ok)throw new Error((await response.json()).error??"Worklist download unavailable");
      downloadCommercialCsvFile("trace-qms-accounting-exception-worklist.csv",await response.blob());
    }catch(error){setError(error instanceof Error?error.message:"Worklist download unavailable");}finally{setDownloading(false);}
  }
  return <section hidden={!active} aria-label="Consolidated accounting exception worklist">
    <div className="workspace-disclosure-content">
      <p>Historical statement discrepancies and current customer and invoice export exceptions for this sandbox. Repeated statement comparisons remain separate evidence. Observations and approvals do not resolve discrepancies.</p>
      <div role="group" aria-label="Accounting work queue">
        <button type="button" aria-pressed={queue==="sources"} disabled={downloading} onClick={()=>setQueue("sources")}>Source exceptions and assignment</button>
        <button type="button" aria-pressed={queue==="assigned"} disabled={downloading} onClick={()=>setQueue("assigned")}>Assigned cases and financial controls</button>
      </div>
      {selectedCase&&selectedCase.connectionId===connectionId&&(!customerAccountId||selectedCase.customerAccountId===customerAccountId)&&<div ref={caseAnchor} tabIndex={-1}><AccountingCasePanel key={selectedCase.sourceId+":"+selectedCase.ordinal+":"+(caseIntent??"default")} scope={selectedCase} initialAction={caseIntent} onBlocked={setCaseBlocked} disabled={disabled||!canManage} onChanged={()=>{setRefresh(n=>n+1);onChanged();}} onClose={()=>setSelectedCase(null)}/></div>}
      {caseBlocked&&<p role="status">Finish or recover the open case action before opening another case.</p>}
      <AccountingFinancialControls key={"controls:"+connectionId+":"+(customerAccountId??"all")} connectionId={connectionId} customerAccountId={customerAccountId} active={active&&queue==="assigned"} caseBlocked={caseBlocked} version={refresh+version} onOpen={openCase}
        onUnassigned={()=>{setQueue("sources");setView("unassigned");setKind("all");setPage(1);}}/>
      {queue==="sources"&&<>
      <label>View <select disabled={downloading} value={view} onChange={event=>{setView(event.target.value);setPage(1);}}>
        <option value="unassigned">Needs assignment</option><option value="attention">Needs follow-up or review</option><option value="overdue">Overdue deadlines</option><option value="plans">Pending correction plans</option><option value="all">All exceptions, including observed</option>
      </select></label>
      <label>Type <select disabled={downloading} value={kind} onChange={event=>{setKind(event.target.value);setPage(1);}}>
        <option value="all">All accounting exceptions</option><option value="statements">Recorded statement exceptions</option><option value="customer-exports">Customer export exceptions</option><option value="invoice-exports">Invoice export exceptions</option>
      </select></label>
      <button type="button" disabled={downloading} onClick={()=>{setPage(1);setRefresh(n=>n+1);}}>Refresh worklist</button>
      <button type="button" disabled={!current||downloading} onClick={()=>void download()}>Download audited worklist CSV</button>
      {error&&<p role="alert">{error}</p>}
      {loaded!==key&&<p role="status">Loading accounting worklist…</p>}
      {current&&<>
        <p>{date(new Date(current.asOf))} · {current.total} exceptions in view · {current.statementExceptions} statement / {current.customerExportExceptions} customer export / {current.invoiceExportExceptions} invoice export · {current.pendingPlans} pending plans · {current.overdue} overdue</p>
        {!current.total&&<p>No exceptions match this view.</p>}
        {current.rows.map(row=><article key={row.comparisonId?row.comparisonId+":"+row.ordinal:row.jobId}>
          <h5>{row.customerCode} · {row.kind==="STATEMENT_EXCEPTION"?row.sourceLabel+" · Row "+row.ordinal:row.kind==="INVOICE_EXPORT"?"Invoice export · "+row.invoiceNumber:"Customer export"}</h5>
          <p>{row.flags.map(label).join(" · ")}</p>
          <p>{label(row.state)}{row.overdue?" · overdue":""} · recorded or updated {date(row.observedAt)}{row.dueAt&&" · due "+date(row.dueAt)}</p>
          <p>{row.caseEventId?("Case "+label(row.caseState??"")+" · "+row.ownerName+(row.caseOwnerEligible===false?" · owner access inactive":"")+(row.caseDueAt?" · case due "+date(row.caseDueAt):"")):"No assigned case"}</p>
          {row.comparisonId&&<button type="button" disabled={disabled||caseBlocked} onClick={()=>onOpenComparison(row.customerAccountId,row.comparisonId!)}>Open recorded comparison</button>}
          <button type="button" disabled={caseBlocked} onClick={()=>openCase({connectionId,customerAccountId:row.customerAccountId,sourceKind:row.kind,sourceId:(row.comparisonId??row.jobId)!,ordinal:row.ordinal??0})}>{row.caseEventId?(canManage?"Manage case":"View case"):(canManage?"Assign exception":"View exception")}</button>
          {row.invoiceId&&<button type="button" disabled={disabled||caseBlocked} onClick={event=>onOpenInvoice(row.invoiceId!,event.currentTarget,()=>setRefresh(n=>n+1))}>Open invoice ledger</button>}
          {row.jobId&&<p>Job {row.jobId} · Review in Operations and recovery. No automatic retry.</p>}
        </article>)}
        <button type="button" disabled={page===1||downloading} onClick={()=>setPage(n=>n-1)}>Previous</button>
        <span> Page {page} of {Math.max(1,Math.ceil(current.total/50))} </span>
        <button type="button" disabled={page*50>=current.total||downloading} onClick={()=>setPage(n=>n+1)}>Next</button>
      </>}
      </>}
    </div>
  </section>;
}
