"use client";

import { useCallback,useEffect,useRef,useState } from "react";
import type { CloseoutSnapshot,CloseoutPreview,CloseoutHistory,CloseoutPortfolio,CloseoutOversight,CloseoutRecord } from "@/lib/platform/quickbooks-period-closeout";
import { formatReceivablesAmount } from "@/lib/platform/receivables-aging";
import { downloadCommercialCsvFile } from "@/lib/platform/commercial-csv";
import { closeoutFollowupAreas,type AccountingFollowup } from "@/lib/platform/accounting-workspace-navigation";
import { AccountingSubmissionRecovery,useRecoverableAccountingSubmission,type AccountingSubmissionInput } from "./recoverable-accounting-submission";

const endpoint="/api/platform/accounting/quickbooks/closeout";
type Scope={connectionId:string;customerAccountId:string;month:string};
type OpenInvoice=(id:string,button:HTMLButtonElement,refresh:()=>void)=>void;
const label=(value:string)=>value.replaceAll("_"," ").toLowerCase();
const time=(value:Date|string|null|undefined)=>value?new Date(value).toLocaleString():"—";
const money=(cents:string)=>formatReceivablesAmount(cents);
const lastCompletedMonth=()=>{
  const now=new Date();const previous=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-1,1));
  return previous.toISOString().slice(0,7);
};
function query(values:Record<string,string>){return new URLSearchParams(values).toString();}
async function read<T>(params:string,signal?:AbortSignal):Promise<T>{
  const res=await fetch(endpoint+"?"+params,{cache:"no-store",credentials:"same-origin",signal});
  const body=await res.json();
  if(!res.ok)throw new Error(body.error??"Accounting closeout unavailable");
  return body.data;
}
async function download(params:string,filename:string){
  const res=await fetch(endpoint+"?"+params+"&format=csv",{cache:"no-store",credentials:"same-origin"});
  if(!res.ok)throw new Error((await res.json()).error??"Closeout export unavailable");
  downloadCommercialCsvFile(filename,await res.blob());
}
const controlLabels:Record<string,string>={
  CUSTOMER_MAPPING_MISSING:"Customer mapping missing",
  LOCAL_LEDGER_VARIANCE:"Local event-to-ledger balance differences",
  LOCAL_ACCOUNTING_MAPPING_FLAGS:"Local accounting mapping exceptions",
  LOCAL_RECONCILIATION_FOLLOWUP_OUTSTANDING:"Local reconciliation reviews still outstanding or stale",
  CUSTOMER_OR_INVOICE_EXPORT_UNSETTLED:"Customer or invoice export jobs unsettled",
  ACCOUNTING_CASE_FOLLOWUP_OUTSTANDING:"Assigned accounting cases awaiting follow-up",
  STATEMENT_REVIEW_FOLLOWUP_OUTSTANDING:"Unacknowledged historical statement exceptions",
  COMPLETE_STATEMENT_REQUIRED:"Complete mapped-customer statement required",
  LATEST_STATEMENT_NOT_COMPLETE:"Latest statement covers only supplied rows",
  STATEMENT_PREDATES_PERIOD_END:"Statement comparison predates month end",
  STATEMENT_FRESHNESS_UNAVAILABLE:"Earlier statement lacks a local mapping evidence digest; prepare a new comparison",
  STATEMENT_MAPPING_EVIDENCE_STALE:"Statement comparison local mapping evidence changed",
  LATEST_STATEMENT_EXCEPTIONS:"Latest statement has original discrepancies",
  LATE_RECORDED_PERIOD_EVENTS_INCLUDED:"Late-recorded events included in the month",
  NO_PERIOD_MOVEMENT:"No recorded movements in the month",
};
function controlLabel(code:string){return controlLabels[code]??label(code);}

export function AccountingCloseoutDisclosure({connectionId,customerAccountId,canManage,onOpenInvoice,active,version,onFollowup,onBlocked}:{
  connectionId:string;customerAccountId?:string;canManage:boolean;onOpenInvoice:OpenInvoice;active:boolean;version:number;
  onFollowup:(customerId:string,area:AccountingFollowup)=>void;onBlocked:(blocked:boolean)=>void;
}){
  const [month,setMonth]=useState(lastCompletedMonth);
  const [registerMode,setRegisterMode]=useState<"portfolio"|"oversight">("portfolio");
  const [selected,setSelected]=useState(customerAccountId??"");
  const [busy,setBusy]=useState(false);
  const [revision,setRevision]=useState(0);
  const evidenceVersion=revision+":"+version;
  const changeBusy=useCallback((value:boolean)=>{setBusy(value);onBlocked(value);},[onBlocked]);
  const valid=/^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(month)&&month<=lastCompletedMonth();
  return <section hidden={!active} aria-label="Monthly accounting closeout">
    <div className="workspace-disclosure-content">
      <p>Internal sandbox evidence and independent review only. Does not lock a period, authorize a transaction, certify a balance, or change QuickBooks.</p>
      <label>Completed UTC month <input type="month" min="2000-01" max={lastCompletedMonth()} value={month} disabled={busy}
        onChange={event=>{setMonth(event.target.value);if(!customerAccountId)setSelected("");}}/></label>
      {!valid&&<p role="status">Select a completed calendar month.</p>}
      {valid&&!customerAccountId&&<>
        <label>Register <select value={registerMode} disabled={busy} onChange={event=>{setRegisterMode(event.target.value==="oversight"?"oversight":"portfolio");setSelected("");}}>
          <option value="portfolio">Recorded decisions and totals</option><option value="oversight">Current evidence and review status</option>
        </select></label>
        {registerMode==="portfolio"?<CloseoutRegister key={connectionId+":"+month} connectionId={connectionId} month={month} revision={evidenceVersion} active={active} disabled={busy}
          onSelect={id=>setSelected(id)}/>:<CloseoutOversightRegister key={connectionId+":"+month} connectionId={connectionId} month={month} revision={evidenceVersion} active={active} disabled={busy}
          onSelect={id=>setSelected(id)}/>}
      </>}
      {valid&&selected&&<CloseoutCustomer key={connectionId+":"+selected+":"+month} scope={{connectionId,customerAccountId:selected,month}}
        canManage={canManage} onOpenInvoice={onOpenInvoice} active={active} evidenceVersion={version} onFollowup={onFollowup} onBusy={changeBusy} onChanged={()=>setRevision(n=>n+1)} onClose={customerAccountId?undefined:()=>setSelected("")}/>}
    </div>
  </section>;
}
function CloseoutRegister({connectionId,month,revision,active,disabled,onSelect}:{
  connectionId:string;month:string;revision:string;active:boolean;disabled:boolean;onSelect:(id:string)=>void;
}){
  const [view,setView]=useState("all");
  const [page,setPage]=useState(1);
  const [refresh,setRefresh]=useState(0);
  const [report,setReport]=useState<CloseoutPortfolio|null>(null);
  const [loaded,setLoaded]=useState("");
  const [notice,setNotice]=useState("");
  const [downloading,setDownloading]=useState(false);
  const base=query({connectionId,month,mode:"portfolio",view});
  const q=base+"&page="+page;
  const key=q+":"+revision+":"+refresh;
  const current=loaded===key?report:null;
  useEffect(()=>{
    if(!active)return;
    const controller=new AbortController();
    void read<CloseoutPortfolio>(q,controller.signal).then(data=>{if(!controller.signal.aborted){setReport(data);setLoaded(key);setNotice("");}})
      .catch(e=>{if(!controller.signal.aborted){setReport(null);setLoaded(key);setNotice(e instanceof Error?e.message:"Register unavailable");}});
    return()=>controller.abort();
  },[q,key,active]);
  async function exportRegister(){
    setDownloading(true);setNotice("");
    try{await download(base,"trace-qms-sandbox-closeout-register.csv");}catch(e){setNotice(e instanceof Error?e.message:"Export unavailable");}finally{setDownloading(false);}
  }
  return <section aria-label="Closeout portfolio register">
    <h4>Monthly closeout register</h4>
    <p>Latest recorded readiness and decision per customer. A historical acceptance may no longer reflect current evidence; open a customer to recalculate.</p>
    <label>View <select value={view} disabled={downloading} onChange={e=>{setView(e.target.value);setPage(1);}}>
      <option value="all">All scoped accounts</option><option value="attention">Not accepted for local review</option><option value="reviewed">Previously accepted local reviews</option>
    </select></label>
    <button type="button" disabled={downloading} onClick={()=>{setPage(1);setRefresh(n=>n+1);}}>Refresh register</button>
    <button type="button" disabled={!current||downloading} onClick={()=>void exportRegister()}>Download audited register</button>
    {notice&&<p role="alert">{notice}</p>}
    {loaded!==key&&<p role="status">Loading closeout register…</p>}
    {current&&<>
      <p>{current.total} accounts in this view · {current.notPrepared} not prepared · {current.awaiting} awaiting decision · {current.reviewed} previously accepted</p>
      {!!current.recordedTotals.length&&<section aria-label="Recorded local financial totals">
        <h5>Recorded local financial totals</h5>
        <p>Latest recorded packets for {current.recordedAccounts} accounts in this view, including held packets. Unprepared accounts are excluded. Observation dates may differ; these are not current QuickBooks balances.</p>
        {current.recordedTotals.map(row=><p key={row.currency}><strong>{row.currency}</strong> · {row.accounts} accounts · opening {money(row.openingCents)} · period movement {money(row.periodChangeCents)} · closing {money(row.closingCents)} · later movement {money(row.laterChangeCents)} · {row.exceptionCount} invoice variances</p>)}
      </section>}
      {!current.total&&<p>No matching customers in this sandbox scope.</p>}
      {current.rows.map(row=><article key={row.customerAccountId}>
        <h5>{row.displayName} · {row.customerCode}</h5>
        <p>{row.customerMapped?"Customer mapped":"Customer not mapped"} · {row.sequence?"Revision "+row.sequence+" · "+label(row.readiness??""):"Not prepared"}
          {row.closeoutId&&" · "+label(row.decision??"AWAITING_REVIEW")} {row.blockerCount!==null&&" · "+row.blockerCount+" blocker categories"}</p>
        {row.recordedAt&&<p>Recorded {time(row.recordedAt)}</p>}
        <button type="button" disabled={disabled} onClick={()=>onSelect(row.customerAccountId)}>Open customer closeout</button>
      </article>)}
      <button type="button" disabled={page===1||downloading} onClick={()=>setPage(n=>n-1)}>Previous</button>
      <span> Page {page} of {Math.max(1,Math.ceil(current.total/current.pageSize))} </span>
      <button type="button" disabled={page*current.pageSize>=current.total||downloading} onClick={()=>setPage(n=>n+1)}>Next</button>
    </>}
  </section>;
}
const oversightLabels:Record<string,string>={
  CURRENT_ACCEPTED_LOCAL:"Current evidence matches independent local acceptance",READY_NOT_PREPARED:"Ready; prepare a packet",
  HELD_NOT_PREPARED:"Held; prepare after reviewing blockers",READY_AWAITING_REVIEW:"Ready; independent review needed",HELD_AWAITING_REVIEW:"Held; independent review needed",
  EVIDENCE_CHANGED_REPREPARE:"Evidence changed; prepare a new revision",EVIDENCE_CHANGED_AWAITING_DECISION:"Evidence changed; return or withdraw pending packet",
  HELD_ACKNOWLEDGED:"Held and acknowledged; follow-up remains",REPREPARE_REQUIRED:"Returned or withdrawn; prepare a new revision",
};
function CloseoutOversightRegister({connectionId,month,revision,active,disabled,onSelect}:{
  connectionId:string;month:string;revision:string;active:boolean;disabled:boolean;onSelect:(id:string)=>void;
}){
  const [page,setPage]=useState(1),[refresh,setRefresh]=useState(0),[report,setReport]=useState<CloseoutOversight|null>(null),
    [loaded,setLoaded]=useState(""),[error,setError]=useState(""),[downloading,setDownloading]=useState(false);
  const q=query({connectionId,month,mode:"oversight",page:String(page)}),key=q+":"+revision+":"+refresh,current=loaded===key?report:null;
  useEffect(()=>{
    if(!active)return;
    const ac=new AbortController();
    void read<CloseoutOversight>(q,ac.signal).then(data=>{if(!ac.signal.aborted){setReport(data);setLoaded(key);setError("");}})
      .catch(e=>{if(!ac.signal.aborted){setReport(null);setLoaded(key);setError(e instanceof Error?e.message:"Current oversight unavailable");}});
    return()=>ac.abort();
  },[q,key,active]);
  async function exportPage(){
    setDownloading(true);setError("");
    try{await download(q,"trace-qms-sandbox-closeout-oversight-page.csv");}
    catch(e){setError(e instanceof Error?e.message:"Export unavailable");}finally{setDownloading(false);}
  }
  return <section aria-label="Current closeout oversight">
    <h4>Current closeout oversight</h4>
    <p>Rechecks five customers per page against current local evidence. Historical decisions remain recorded; only a matching ready packet counts as accepted at this observation. Each page and download is independently recalculated, not a frozen all-account report.</p>
    <button type="button" disabled={downloading} onClick={()=>setRefresh(n=>n+1)}>Refresh current page</button>
    <button type="button" disabled={!current||downloading} onClick={()=>void exportPage()}>Download audited current page</button>
    {error&&<p role="alert">{error}</p>}
    {loaded!==key&&<p role="status">Recalculating local closeout evidence…</p>}
    {current&&<>
      <p>Observed {time(current.asOf)} · {current.summary.checked} checked on this page of {current.total} candidates</p>
      <p><strong>{current.summary.currentAccepted} currently accepted · {current.summary.attention} need review</strong> · {current.summary.changedEvidence} changed evidence · {current.summary.held} held · {current.summary.notPrepared} not prepared · {current.summary.awaitingDecision} awaiting decision</p>
      {current.totals.map(row=><p key={row.currency}><strong>{row.currency} — current page only</strong> · {row.accounts} accounts · opening {money(row.openingCents)} · month movement {money(row.periodChangeCents)} · closing {money(row.closingCents)} · current ledger {money(row.currentBalanceCents)} · {row.exceptionCount} invoice variances</p>)}
      {!current.rows.length&&<p>No accounts on this page.</p>}
      {current.rows.map(row=><article key={row.customerAccountId}>
        <h5>{row.displayName} · {row.customerCode}</h5>
        <p><strong>{oversightLabels[row.state]??label(row.state)}</strong> · current {label(row.currentReadiness)}{row.decision&&" · recorded "+label(row.decision)}{row.sequence&&" · revision "+row.sequence}</p>
        {row.recordedAt&&<p>Packet recorded {time(row.recordedAt)}</p>}
        {!!row.blockers.length&&<ul>{row.blockers.map(b=><li key={b.code}>{controlLabel(b.code)} ({b.count})</li>)}</ul>}
        {row.caseOversight&&<p>{row.caseOversight.overdue} overdue · {row.caseOversight.urgent} urgent · {row.caseOversight.reassignmentRequired} need reassignment</p>}
        <button type="button" disabled={disabled} onClick={()=>onSelect(row.customerAccountId)}>Open customer closeout</button>
      </article>)}
      <button type="button" disabled={page===1||downloading} onClick={()=>setPage(n=>n-1)}>Previous</button> Page {page} of {Math.max(1,Math.ceil(current.total/current.pageSize))} <button type="button" disabled={page*current.pageSize>=current.total||downloading} onClick={()=>setPage(n=>n+1)}>Next</button>
    </>}
  </section>;
}
function EvidencePacket({snapshot,onOpenInvoice,refresh}:{
  snapshot:CloseoutSnapshot;onOpenInvoice:OpenInvoice;refresh:()=>void;
}){
  const [exceptionPage,setExceptionPage]=useState(1);
  return <div>
    <p><strong>{snapshot.readiness==="READY"?"Ready for independent internal review":"Held for follow-up"}</strong> · {snapshot.start} through {snapshot.end} UTC · observed {time(snapshot.asOf)}</p>
    <p>{snapshot.ledgerEventCount} ledger events checked · {snapshot.mappingExceptionCount} invoice mapping exceptions · {snapshot.unsettledJobs} unsettled export jobs · {snapshot.historicalOutstanding} outstanding statement reviews{snapshot.openAccountingCases!==undefined&&" · "+snapshot.openAccountingCases+" open accounting cases"}{snapshot.historicalRemediated!==undefined&&" · "+snapshot.historicalRemediated+" independently rechecked historical exceptions"}</p>
    {snapshot.caseOversight&&<p>Case oversight: {snapshot.caseOversight.overdue} overdue · {snapshot.caseOversight.urgent} urgent · {snapshot.caseOversight.reassignmentRequired} need owner reassignment. Manage these in the consolidated accounting worklist before closeout.</p>}
    {snapshot.statement?<p>Latest manually supplied statement: {time(snapshot.statement.recordedAt)} · {label(snapshot.statement.coverage)} · {snapshot.statement.sourceCount} rows · {snapshot.statement.exceptionCount} original exceptions</p>:<p>No statement comparison recorded.</p>}
    {snapshot.blockers.length>0&&<div><h5>Closeout blockers</h5><ul>{snapshot.blockers.map(item=><li key={item.code}>{controlLabel(item.code)} ({item.count})</li>)}</ul></div>}
    {snapshot.warnings.length>0&&<div><h5>Closeout observations</h5><ul>{snapshot.warnings.map(item=><li key={item.code}>{controlLabel(item.code)} ({item.count})</li>)}</ul></div>}
    <h5>Local financial movements by currency</h5>
    {!snapshot.currencies.length&&<p>No issued invoice ledger records.</p>}
    {snapshot.currencies.map(row=><article key={row.currency}>
      <h6>{row.currency} · {row.invoiceCount} issued or formerly issued invoices</h6>
      <p>Opening {money(row.openingCents)} · issued {money(row.issuedCents)} · voided {money(row.voidedCents)} · payments {money(row.paymentCents)} · payment reversals {money(row.paymentReversalCents)} · credits {money(row.creditCents)} · credit reversals {money(row.creditReversalCents)}</p>
      <p><strong>Period change {money(row.periodChangeCents)} · closing {money(row.closingCents)}</strong></p>
      <p>Later movement {money(row.laterChangeCents)} · current ledger {money(row.currentBalanceCents)} · event-to-ledger difference {money(row.differenceCents)} · {row.exceptionCount} invoice variances</p>
      <p>{row.periodEventCount} period events, {row.lateRecordedCount} recorded after month end</p>
    </article>)}
    {!!snapshot.ledgerExceptions.length&&<section aria-label="Invoice ledger differences">
      <h5>Invoice-level ledger variances</h5>
      {snapshot.ledgerExceptions.slice((exceptionPage-1)*50,exceptionPage*50).map(row=><div key={row.invoiceId}>
        <p>Invoice {row.invoiceNumber} · {row.currency} · difference {money(row.differenceCents)}</p>
        <button type="button" onClick={event=>onOpenInvoice(row.invoiceId,event.currentTarget,refresh)}>Open invoice ledger</button>
      </div>)}
      <button type="button" disabled={exceptionPage===1} onClick={()=>setExceptionPage(n=>n-1)}>Previous variances</button>
      <span> Page {exceptionPage} of {Math.ceil(snapshot.ledgerExceptions.length/50)} </span>
      <button type="button" disabled={exceptionPage*50>=snapshot.ledgerExceptions.length} onClick={()=>setExceptionPage(n=>n+1)}>Next variances</button>
    </section>}
    <p>Evidence digest: <code>{snapshot.evidenceDigest}</code></p>
  </div>;
}
function CloseoutCustomer({scope,canManage,onOpenInvoice,onBusy,onChanged,onClose,active,evidenceVersion,onFollowup}:{
  scope:Scope;canManage:boolean;onOpenInvoice:OpenInvoice;onBusy:(value:boolean)=>void;onChanged:()=>void;onClose?:()=>void;
  active:boolean;evidenceVersion:number;onFollowup:(customerId:string,area:AccountingFollowup)=>void;
}){
  const [previewData,setPreview]=useState<CloseoutPreview|null>(null);
  const [previewLoaded,setPreviewLoaded]=useState("");
  const [history,setHistory]=useState<CloseoutHistory|null>(null);
  const [historyPage,setHistoryPage]=useState(1);
  const [selectedRecord,setSelectedRecord]=useState("");
  const [record,setRecord]=useState<CloseoutRecord|null>(null);
  const [refresh,setRefresh]=useState(0);
  const [busy,setBusy]=useState(false);
  const submission=useRecoverableAccountingSubmission(endpoint,"Closeout action not recorded");
  const [notice,setNotice]=useState("");
  const [historyError,setHistoryError]=useState("");
  const [recordError,setRecordError]=useState("");
  const [reason,setReason]=useState("");
  const [choice,setChoice]=useState("");
  const [confirmed,setConfirmed]=useState(false);
  const inFlight=useRef(false);
  const q=query({...scope,mode:"preview"});
  const previewKey=q+":"+refresh+":"+evidenceVersion,preview=previewLoaded===previewKey?previewData:null;
  const hq=query({...scope,mode:"history",page:String(historyPage)});
  const rq=selectedRecord?query({...scope,mode:"record",closeoutId:selectedRecord}):"";
  function reload(){setPreview(null);setHistory(null);setRefresh(n=>n+1);}
  useEffect(()=>{
    if(!active)return;
    const controller=new AbortController();
    void read<CloseoutPreview>(q,controller.signal).then(data=>{
      if(!controller.signal.aborted){setPreview(data);setPreviewLoaded(previewKey);setChoice("");setConfirmed(false);}
    }).catch(e=>{if(!controller.signal.aborted){setNotice(e instanceof Error?e.message:"Closeout preview unavailable");setPreview(null);}});
    return()=>controller.abort();
  },[q,previewKey,active]);
  useEffect(()=>{
    if(!active)return;
    const controller=new AbortController();
    void read<CloseoutHistory>(hq,controller.signal).then(data=>{if(!controller.signal.aborted){setHistory(data);setHistoryError("");}})
      .catch(e=>{if(!controller.signal.aborted){setHistory(null);setHistoryError(e instanceof Error?e.message:"History unavailable");}});
    return()=>controller.abort();
  },[hq,refresh,active]);
  useEffect(()=>{
    if(!rq||!active)return;
    const controller=new AbortController();
    void read<CloseoutRecord>(rq,controller.signal).then(data=>{if(!controller.signal.aborted){setRecord(data);setRecordError("");}})
      .catch(e=>{if(!controller.signal.aborted){setRecord(null);setRecordError(e instanceof Error?e.message:"Recorded packet unavailable");}});
    return()=>controller.abort();
  },[rq,refresh,active]);
  const latest=preview?.latest;
  const pending=!!latest&&!latest.decision;
  const unchangedAccepted=latest?.decision?.decision==="ACCEPT_LOCAL_READY"&&preview?.state!=="EVIDENCE_CHANGED";
  const options=pending?(latest.actorIdentityId===preview?.actorIdentityId?["WITHDRAW"]:
    preview?.state==="EVIDENCE_CHANGED"?["RETURN_FOR_FOLLOWUP"]:latest.readiness==="READY"?["ACCEPT_LOCAL_READY","RETURN_FOR_FOLLOWUP"]:["ACKNOWLEDGE_HELD","RETURN_FOR_FOLLOWUP"]):[];
  function start(){if(inFlight.current||submission.busy)return false;inFlight.current=true;setBusy(true);onBusy(true);setNotice("");return true;}
  function end(){inFlight.current=false;setBusy(false);onBusy(!!submission.pending);}
  useEffect(()=>{onBusy(busy||submission.busy||!!submission.pending);return()=>onBusy(false);},[busy,submission.busy,submission.pending,onBusy]);
  async function save(){
    if(!preview||!canManage||!reason.trim()||!confirmed||unchangedAccepted||(pending&&!options.includes(choice))||submission.pending||busy)return;
    const common={...scope,submissionKey:crypto.randomUUID(),reason:reason.trim(),confirmed:true};
    const payload=pending?{...common,action:"DECIDE",closeoutId:latest!.id,decision:choice,evidenceDigest:latest!.evidenceDigest}:
      {...common,action:"PREPARE",expectedSequence:latest?.sequence??0,evidenceDigest:preview.snapshot.evidenceDigest};
    await recordSubmission(payload);
  }
  async function recordSubmission(payload:AccountingSubmissionInput,retry=false){
    if(!canManage||busy)return;
    setNotice("");
    const result=await submission.run(payload,retry);
    if(!result)return;
    if(result.status==="saved"){setNotice(payload.action==="DECIDE"?"Closeout review recorded. No accounting period was locked.":"Closeout evidence prepared for independent review.");setReason("");setHistoryPage(1);onChanged();}
    else if(result.status==="rejected")setNotice(result.message);
    else setNotice("Recording not confirmed. Current evidence and history are being refreshed.");
    setConfirmed(false);reload();
  }
  async function exportPacket(recorded=false){
    if(!start())return;
    try{await download(recorded?rq:q,"trace-qms-sandbox-closeout-evidence.csv");}
    catch(e){setNotice(e instanceof Error?e.message:"Evidence export unavailable");}finally{end();}
  }
  return <section aria-label="Customer monthly accounting closeout">
    <h4>Customer closeout · {preview?.snapshot.customerCode??scope.month}</h4>
    <button type="button" disabled={busy||submission.busy} onClick={reload}>Refresh current evidence and history</button>
    {onClose&&<button type="button" disabled={busy||submission.busy||!!submission.pending} onClick={onClose}>Close customer</button>}
    <button type="button" disabled={!preview||busy||submission.busy} onClick={()=>void exportPacket()}>Download audited fresh evidence</button>
    {notice&&<p role="status">{notice}</p>}
    {submission.pending&&<AccountingSubmissionRecovery busy={submission.busy||busy} disabled={!canManage}
      onRetry={()=>void recordSubmission(submission.pending!,true)} onClear={()=>{submission.clear();reload();}}/>}
    {preview&&<>
      <EvidencePacket key={preview.snapshot.evidenceDigest} snapshot={preview.snapshot} onOpenInvoice={onOpenInvoice} refresh={reload}/>
      {closeoutFollowupAreas(preview.snapshot.blockers).length>0&&<div role="group" aria-label="Follow up closeout blockers">
        {closeoutFollowupAreas(preview.snapshot.blockers).map(area=><button key={area} type="button" disabled={busy||submission.busy||!!submission.pending} onClick={()=>onFollowup(scope.customerAccountId,area)}>
          {area==="reconciliation"?"Review invoice mapping and follow-up":area==="exceptions"?"Review accounting exceptions":"Review statement evidence"}
        </button>)}
      </div>}
      <h5>Latest recorded closeout</h5>
      <p>{label(preview.state)}{latest&&" · revision "+latest.sequence+" · "+time(latest.recordedAt)}</p>
      {preview.state==="EVIDENCE_CHANGED"&&<p>The prior snapshot remains historical. Return or withdraw an undecided proposal, then prepare a new revision.</p>}
      {latest&&<p>Prepared by {latest.actorIdentityId}: {latest.reason}{latest.decision&&" · Decision: "+label(latest.decision.decision)}</p>}
      {unchangedAccepted&&<p>Current evidence matches the previously accepted internal review. No new proposal is needed.</p>}
      {canManage&&!unchangedAccepted&&!submission.pending&&<form onSubmit={event=>{event.preventDefault();void save();}}>
        {pending&&<label>Review decision <select required value={choice} disabled={busy||submission.busy} onChange={event=>{setChoice(event.target.value);setConfirmed(false);}}>
          <option value="">Select decision</option>{options.map(value=><option key={value} value={value}>{label(value)}</option>)}
        </select></label>}
        <label>{pending?"Decision reason":"Preparation reason"} <textarea required maxLength={1000} disabled={busy||submission.busy} value={reason} onChange={event=>setReason(event.target.value)}/></label>
        <label><input type="checkbox" disabled={busy||submission.busy} checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/> I confirm this is internal sandbox closeout evidence only, not authorization to change financial records or close a period.</label>
        <button type="submit" disabled={busy||submission.busy||!reason.trim()||!confirmed||(pending&&!choice)}>{pending?"Record closeout decision":"Prepare immutable closeout evidence"}</button>
      </form>}
    </>}
    <h5>Recorded evidence and independent review history</h5>
    {historyError&&<p role="alert">{historyError}</p>}
    {history&&<>
      {!history.rows.length&&<p>No closeout revisions recorded for this month.</p>}
      {history.rows.map(item=><article key={item.id}>
        <p><strong>Revision {item.sequence} · {label(item.readiness)}</strong> · {item.blockerCount} blocker categories · {time(item.recordedAt)}</p>
        <p>{item.reason} · Preparer {item.actorIdentityId}</p>
        {item.decision?<p>{label(item.decision.decision)} · {item.decision.reason} · Reviewer {item.decision.actorIdentityId} · {time(item.decision.recordedAt)}</p>:<p>Awaiting independent decision or withdrawal.</p>}
        <button type="button" disabled={busy} onClick={()=>{if(selectedRecord!==item.id){setRecord(null);setSelectedRecord(item.id);}}}>Open recorded evidence</button>
      </article>)}
      <button type="button" disabled={historyPage===1||busy} onClick={()=>{setHistory(null);setHistoryPage(n=>n-1);}}>Previous revisions</button>
      <span> Page {historyPage} </span>
      <button type="button" disabled={!history.hasMore||busy||historyPage>=200} onClick={()=>{setHistory(null);setHistoryPage(n=>n+1);}}>Next revisions</button>
    </>}
    {selectedRecord&&<section aria-label="Recorded closeout evidence">
      <button type="button" disabled={busy} onClick={()=>{setSelectedRecord("");setRecord(null);}}>Close recorded packet</button>
      <button type="button" disabled={!record||busy} onClick={()=>void exportPacket(true)}>Download audited recorded packet</button>
      {recordError&&<p role="alert">{recordError}</p>}
      {record&&<EvidencePacket key={record.id} snapshot={record.snapshot} onOpenInvoice={onOpenInvoice} refresh={reload}/>}
    </section>}
  </section>;
}
