"use client";

import { useEffect,useState } from "react";
import { AccountingRemediationPanel } from "./platform-accounting-remediation";
import type { CaseScope,CaseDetail,CaseRegister,CaseMutation } from "@/lib/platform/quickbooks-exception-cases";
import type { CorrectionSnapshot,RehearsalHistory } from "@/lib/platform/quickbooks-correction-rehearsal";
import { downloadCommercialCsvFile } from "@/lib/platform/commercial-csv";
import { submitWorkspaceChange } from "@/lib/workspace-submission";

const endpoint="/api/platform/accounting/quickbooks/cases";
const simulation="/api/platform/accounting/quickbooks/rehearsals";
const label=(v:string)=>v.replaceAll("_"," ").toLowerCase();
const date=(v:Date|string|null)=>v?new Date(v).toLocaleString():"—";
const scopeQuery=(s:CaseScope)=>new URLSearchParams({...s,ordinal:String(s.ordinal)}).toString();
async function load<T>(url:string,signal?:AbortSignal):Promise<T>{
  const res=await fetch(url,{cache:"no-store",signal});
  const body=await res.json();
  if(!res.ok)throw new Error(body.error??"Accounting evidence unavailable");
  return body.data;
}
async function download(url:string,name:string){
  const res=await fetch(url,{cache:"no-store"});
  if(!res.ok)throw new Error((await res.json()).error??"Download unavailable");
  downloadCommercialCsvFile(name,await res.blob());
}
type Owner={identityId:string;membershipId:string;name:string};
const ownerKey=(o:Owner)=>o.identityId+":"+o.membershipId;
const initialDue=()=>{const d=new Date(Date.now()+86400000);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);};

export function AccountingCaseRegister({connectionId,customerAccountId,onOpen,version}:{connectionId:string;customerAccountId?:string;onOpen:(s:CaseScope)=>void;version:number}){
  const [opened,setOpened]=useState(false),[view,setView]=useState("open"),[page,setPage]=useState(1),[refresh,setRefresh]=useState(0);
  const [loaded,setLoaded]=useState(""),[report,setReport]=useState<CaseRegister|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const base=new URLSearchParams({connectionId,mode:"register",view,...(customerAccountId?{customerAccountId}:{})}).toString();
  const query=base+"&page="+page,key=query+":"+version+":"+refresh,current=loaded===key?report:null;
  useEffect(()=>{
    if(!opened)return;
    const ac=new AbortController();
    void load<CaseRegister>(endpoint+"?"+query,ac.signal).then(data=>{if(!ac.signal.aborted){setReport(data);setLoaded(key);setError("");}},
      e=>{if(!ac.signal.aborted){setReport(null);setLoaded(key);setError(e.message);}});
    return()=>ac.abort();
  },[opened,query,key]);
  async function exportRegister(){setBusy(true);setError("");try{await download(endpoint+"?"+base+"&format=csv","trace-qms-accounting-case-register.csv");}
    catch(e){setError(e instanceof Error?e.message:"Download unavailable");}finally{setBusy(false);}}
  return <details className="workspace-disclosure" onToggle={e=>{if(e.currentTarget.open)setOpened(true);}}>
    <summary>Assigned accounting cases and follow-up</summary>
    {opened&&<div className="workspace-disclosure-content">
      <p>Ownership and follow-up tracking only. Acknowledgment does not resolve statement or export discrepancies.</p>
      <label>View <select value={view} onChange={e=>{setView(e.target.value);setPage(1);}}>{["open","mine","overdue","escalated","acknowledged","all"].map(v=><option key={v} value={v}>{label(v)}</option>)}</select></label>
      <button type="button" onClick={()=>setRefresh(n=>n+1)}>Refresh cases</button>
      <button type="button" disabled={busy||!current} onClick={()=>void exportRegister()}>Download audited case register</button>
      {error&&<p role="alert">{error}</p>}{loaded!==key&&<p role="status">Loading assigned cases…</p>}
      {current&&<><p>{current.total} cases · {current.open} open · {current.overdue} overdue · {current.reassignmentRequired} need reassignment</p>
        {current.rows.map(r=><article key={r.eventId}><h5>{r.customerCode} · {r.sourceKind==="STATEMENT_EXCEPTION"?"Statement row "+r.ordinal:"Customer export"}</h5>
          <p>{r.ownerName} · {label(r.priority)} · {label(r.state)}{r.overdue?" · overdue":""}{!r.ownerEligible?" · owner access inactive":""} · due {date(r.dueAt)}</p>
          <button type="button" onClick={()=>onOpen({connectionId,customerAccountId:r.customerAccountId,sourceKind:r.sourceKind,sourceId:r.sourceId,ordinal:r.ordinal})}>Open case</button></article>)}
        <button type="button" disabled={page===1} onClick={()=>setPage(n=>n-1)}>Previous</button> Page {page} of {Math.max(1,Math.ceil(current.total/50))} <button type="button" disabled={page*50>=current.total} onClick={()=>setPage(n=>n+1)}>Next</button>
      </>}
    </div>}
  </details>;
}

export function AccountingCasePanel({scope,disabled,onChanged,onClose,initialAction}:{scope:CaseScope;disabled:boolean;onChanged:()=>void;onClose:()=>void;initialAction?:"REASSIGN"|"ESCALATE"|"FOLLOW_UP"}){
  const [data,setData]=useState<CaseDetail|null>(null),[owners,setOwners]=useState<Owner[]>([]),[refresh,setRefresh]=useState(0),[childVersion,setChildVersion]=useState(0),[error,setError]=useState(""),[message,setMessage]=useState("");
  const [action,setAction]=useState<CaseMutation["action"]>("ASSIGN"),[owner,setOwner]=useState(""),[priority,setPriority]=useState<CaseMutation["priority"]>("NORMAL"),[dueAt,setDueAt]=useState(initialDue),[reason,setReason]=useState("");
  const [busy,setBusy]=useState(false),[before,setBefore]=useState<number|null>(null),[loaded,setLoaded]=useState("");
  const base=scopeQuery(scope),query=base+"&mode=detail"+(before?"&before="+before:""),key=query+":"+refresh,current=loaded===key?data:null;
  useEffect(()=>{
    const ac=new AbortController();
    void load<CaseDetail>(endpoint+"?"+query,ac.signal).then(d=>{
      if(ac.signal.aborted)return;setData(d);setLoaded(key);setError("");
      if(!before){
        const preferred=d.latest?.state==="OPEN"&&(initialAction==="REASSIGN"||
          initialAction==="ESCALATE"&&d.latest.dueAt!==null&&new Date(d.latest.dueAt)<=new Date(d.asOf))?initialAction:null;
        setAction(preferred??(d.latest?.state==="ACKNOWLEDGED"?"REOPEN":d.latest?"REASSIGN":"ASSIGN"));setOwner("");
        setPriority(preferred==="ESCALATE"?(d.latest?.priority==="NORMAL"?"HIGH":d.latest?.priority??"HIGH"):d.latest?.priority??"NORMAL");
      }
    },e=>{if(!ac.signal.aborted){setData(null);setLoaded(key);setError(e.message);}});
    if(!disabled)void load<Owner[]>(endpoint+"?"+new URLSearchParams({connectionId:scope.connectionId,mode:"owners"}),ac.signal)
      .then(o=>{if(!ac.signal.aborted)setOwners(o);},e=>{if(!ac.signal.aborted){setOwners([]);setError(e.message);}});
    return()=>ac.abort();
  },[query,key,before,scope.connectionId,disabled,initialAction]);
  const latest=current?.latest;
  const own=!!latest&&latest.ownerIdentityId===current?.actorIdentityId&&latest.ownerMembershipId===current?.actorMembershipId;
  const actions:CaseMutation["action"][]=!latest?["ASSIGN"]:latest.state==="ACKNOWLEDGED"?["REOPEN"]:["REASSIGN","ESCALATE",...(own?["FOLLOW_UP","ACKNOWLEDGE"] as const:[])];
  const choose=["ASSIGN","REASSIGN","REOPEN"].includes(action);
  const selected=choose?owners.find(o=>ownerKey(o)===owner):latest?{identityId:latest.ownerIdentityId,membershipId:latest.ownerMembershipId}:undefined;
  const effectivePriority=action==="FOLLOW_UP"||action==="ACKNOWLEDGE"?latest?.priority??priority:priority;
  function reload(){setBefore(null);setRefresh(n=>n+1);}
  function childChanged(){setChildVersion(n=>n+1);onChanged();}
  async function submit(){
    if(!current||!selected||busy||disabled)return;
    const dt=action==="ACKNOWLEDGE"?null:new Date(dueAt);
    if(dt&&(!Number.isFinite(dt.getTime())||dt<=new Date())){setError("Choose a future follow-up time.");return;}
    setBusy(true);setError("");setMessage("");
    const result=await submitWorkspaceChange(endpoint,{...scope,action,expectedSequence:latest?.sequence??0,sourceDigest:current.source.sourceDigest,
      submissionKey:crypto.randomUUID(),ownerIdentityId:selected.identityId,ownerMembershipId:selected.membershipId,priority:effectivePriority,dueAt:dt?.toISOString()??null,reason},"Case action not recorded");
    setBusy(false);
    if(result.status==="saved"){setReason("");setMessage("Accounting case action recorded. Source evidence was not changed.");onChanged();}
    else setMessage(result.status==="rejected"?result.message:"Save could not be confirmed. Review the refreshed history before retrying.");
    reload();
  }
  return <section className="workspace-disclosure-content">
    <h4>Accounting case</h4><button type="button" disabled={busy} onClick={onClose}>Close case panel</button>
    <button type="button" disabled={busy} onClick={reload}>Refresh case evidence</button>
    {error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}{!current&&loaded!==key&&<p>Loading case…</p>}
    {current&&<>
      <p>{current.source.label}{scope.ordinal?" · Row "+scope.ordinal:""} · {label(current.source.state)} · {current.source.flags.map(label).join(" · ")||"No current source flag"}</p>
      {latest?<p>{label(latest.state)} · {owners.find(o=>o.identityId===latest.ownerIdentityId&&o.membershipId===latest.ownerMembershipId)?.name??latest.ownerIdentityId} · {label(latest.priority)} · due {date(latest.dueAt)}</p>:<p>Unassigned</p>}
      {!disabled&&!before&&(latest||current.source.active)&&<form onSubmit={e=>{e.preventDefault();void submit();}}>
        <label>Action <select value={action} disabled={busy} onChange={e=>{setAction(e.target.value as CaseMutation["action"]);setReason("");}}>{actions.map(a=><option key={a} value={a}>{label(a)}</option>)}</select></label>
        {choose&&<label>Accountable owner <select required disabled={busy} value={owner} onChange={e=>setOwner(e.target.value)}><option value="">Select active accounting owner</option>
          {owners.filter(o=>action!=="REASSIGN"||o.identityId!==latest?.ownerIdentityId||o.membershipId!==latest?.ownerMembershipId).map(o=><option key={ownerKey(o)} value={ownerKey(o)}>{o.name}</option>)}</select></label>}
        {["ASSIGN","REASSIGN","REOPEN","ESCALATE"].includes(action)&&<label>Priority <select value={priority} disabled={busy} onChange={e=>setPriority(e.target.value as CaseMutation["priority"])}>{["NORMAL","HIGH","URGENT"].map(p=><option key={p} value={p}>{label(p)}</option>)}</select></label>}
        {action!=="ACKNOWLEDGE"&&<label>Follow-up due (local time) <input required type="datetime-local" value={dueAt} disabled={busy} onChange={e=>setDueAt(e.target.value)}/></label>}
        <label>Reason and next steps <textarea required maxLength={1000} value={reason} disabled={busy} onChange={e=>setReason(e.target.value)}/></label>
        <button type="submit" disabled={busy||!selected||!reason.trim()}>Record {label(action)}</button>
      </form>}
      <h5>Append-only case history</h5>{current.rows.map(r=><article key={r.id}><p>#{r.sequence} · {label(r.action)} · {label(r.priority)} · {date(r.recordedAt)}</p><p>{r.reason} · owner {r.ownerIdentityId} · actor {r.actorIdentityId} · due {date(r.dueAt)}</p></article>)}
      {before&&<button type="button" onClick={()=>setBefore(null)}>Latest history</button>}{current.nextBefore&&<button type="button" onClick={()=>setBefore(current.nextBefore)}>Older history</button>}
      {latest&&<AccountingRemediationPanel scope={scope} canPrepare={own&&latest.state==="OPEN"} disabled={disabled} version={refresh+childVersion} onChanged={childChanged}/>}
      {scope.sourceKind==="STATEMENT_EXCEPTION"&&latest&&<AccountingCorrectionPanel scope={scope} canPrepare={own&&latest.state==="OPEN"&&current.source.reviewAction==="APPROVE_PLAN"} disabled={disabled} version={refresh+childVersion} onChanged={childChanged}/>}
    </>}
  </section>;
}
function Snapshot({s}:{s:CorrectionSnapshot}){
  const money=(v:number|null)=>v===null?"Unavailable":(v/100).toFixed(2)+" "+(s.invoice?.currency??"");
  return <><p>Current balance {money(s.beforeCents)} · Hypothetical balance {money(s.afterCents)} · Hypothetical change {money(s.deltaCents)}</p>
    {s.blockers.map(b=><p key={b}>{label(b)}</p>)}<p>Simulation only. Execution, ledger changes and provider requests are disabled.</p><p>Evidence SHA-256: <code>{s.evidenceDigest}</code></p></>;
}
function AccountingCorrectionPanel({scope,canPrepare,disabled,version,onChanged}:{scope:CaseScope;canPrepare:boolean;disabled:boolean;version:number;onChanged:()=>void}){
  const [opened,setOpened]=useState(false),[method,setMethod]=useState("REVIEW_ONLY"),[snapshot,setSnapshot]=useState<CorrectionSnapshot|null>(null),[history,setHistory]=useState<RehearsalHistory|null>(null),
    [page,setPage]=useState(1),[refresh,setRefresh]=useState(0),[loaded,setLoaded]=useState(""),[reason,setReason]=useState(""),[reviewReason,setReviewReason]=useState(""),
    [error,setError]=useState(""),[message,setMessage]=useState(""),[busy,setBusy]=useState(false),[confirmed,setConfirmed]=useState(false);
  const fields={connectionId:scope.connectionId,customerAccountId:scope.customerAccountId,comparisonId:scope.sourceId,ordinal:scope.ordinal};
  const base=new URLSearchParams({...fields,ordinal:String(fields.ordinal)}).toString(),key=base+":"+page+":"+refresh+":"+version;
  const current=loaded===key?history:null;
  const [previewKey,setPreviewKey]=useState(""),[unconfirmed,setUnconfirmed]=useState<{scope:string;input:object}|null>(null);
  const evidenceKey=base+":"+version+":"+refresh+":"+method+":"+page;
  const freshSnapshot=previewKey===evidenceKey?snapshot:null;
  const pending=unconfirmed?.scope===base?unconfirmed:null;
  useEffect(()=>{
    if(!opened)return;const ac=new AbortController();
    void load<RehearsalHistory>(simulation+"?"+base+"&mode=history&page="+page,ac.signal).then(d=>{if(!ac.signal.aborted){setHistory(d);setLoaded(key);}},
      e=>{if(!ac.signal.aborted){setHistory(null);setLoaded(key);setError(e.message);}});
    return()=>ac.abort();
  },[opened,base,key,page]);
  async function preview(){setBusy(true);setError("");setSnapshot(null);setConfirmed(false);try{setSnapshot(await load<CorrectionSnapshot>(simulation+"?"+base+"&mode=preview&strategy="+method));setPreviewKey(evidenceKey);}
    catch(e){setError(e instanceof Error?e.message:"Preview unavailable");}finally{setBusy(false);}}
  async function submit(payload:object,retry=false){
    if(busy||disabled||retry&&!pending||!retry&&pending)return;
    const input=retry?pending!.input:{...fields,...payload,submissionKey:crypto.randomUUID(),confirmed:true};
    setBusy(true);setError("");setMessage("");
    const result=await submitWorkspaceChange(simulation,input,"Simulation action not recorded");
    setBusy(false);setSnapshot(null);setConfirmed(false);setRefresh(n=>n+1);setPage(1);
    if(result.status==="saved"){setUnconfirmed(null);setReason("");setReviewReason("");setMessage("Simulation evidence recorded. No accounting correction was executed.");onChanged();}
    else if(result.status==="unconfirmed"||retry){
      setUnconfirmed({scope:base,input});setMessage(result.status==="rejected"?"Identical request rejected: "+result.message+". The original outcome is not confirmed; review history.":"Save not confirmed. Review refreshed history before deciding whether to retry the identical request.");
    }else setMessage(result.message);
  }
  async function exportRecord(id:string){setBusy(true);setError("");try{await download(simulation+"?"+base+"&mode=record&rehearsalId="+id+"&format=csv","trace-qms-accounting-correction-simulation.csv");}
    catch(e){setError(e instanceof Error?e.message:"Download unavailable");}finally{setBusy(false);}}
  return <details className="workspace-disclosure" onToggle={e=>{if(e.currentTarget.open)setOpened(true);}}>
    <summary>Correction simulation and independent review</summary>
    {opened&&<div className="workspace-disclosure-content">
      <p>Only the current assigned owner may prepare a simulation using an independently approved statement plan. The reviewer must be a different accounting manager.</p>
      {error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}
      <button type="button" disabled={busy} onClick={()=>{setSnapshot(null);setRefresh(n=>n+1);setPage(1);}}>Refresh simulation history</button>
      {pending&&<div role="status"><p>Unconfirmed simulation request retained in this panel. No new simulation or decision can be submitted until it is reviewed. Closing the case panel or reloading the page clears this temporary recovery control.</p>
        <button type="button" disabled={busy||disabled||!current||page!==1} onClick={()=>void submit({},true)}>Retry identical request</button>
        <button type="button" disabled={busy||!current||page!==1} onClick={()=>{setUnconfirmed(null);setMessage("Recovery request cleared after history review; this does not establish its outcome.");}}>Clear after reviewing history</button>
      </div>}
      {!pending&&canPrepare&&!disabled&&current&&page===1&&!current.rows.some(r=>!r.decision)&&<>
        <label>Strategy <select value={method} disabled={busy} onChange={e=>{setMethod(e.target.value);setSnapshot(null);setConfirmed(false);}}>
          <option value="REVIEW_ONLY">Review evidence only</option><option value="REHEARSE_REVERSAL">Hypothetical reversal</option><option value="REHEARSE_REPLACEMENT">Hypothetical reversal and replacement</option></select></label>
        <button type="button" disabled={busy} onClick={()=>void preview()}>Preview simulation</button>
        {freshSnapshot&&<form onSubmit={e=>{e.preventDefault();if(confirmed)void submit({action:"PREPARE",strategy:method,evidenceDigest:freshSnapshot.evidenceDigest,reason});}}>
          <Snapshot s={freshSnapshot}/><label>Preparation reason <textarea required maxLength={1000} disabled={busy} value={reason} onChange={e=>setReason(e.target.value)}/></label>
          <label><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> I understand this does not authorize or execute a correction.</label>
          <button type="submit" disabled={busy||!confirmed||!reason.trim()}>Save immutable simulation</button>
        </form>}
      </>}
      {current&&<>{!current.rows.length&&<p>No saved simulations.</p>}
        {current.rows.map(r=><article key={r.id}><h5>{label(r.strategy)} · {r.decision?label(r.decision.decision):"awaiting independent review"}</h5><p>{date(r.recordedAt)} · {r.reason}</p><Snapshot s={r.snapshot}/>
          {r.decision&&<p>Reviewer {r.decision.actorIdentityId} · {r.decision.reason} · {date(r.decision.recordedAt)}</p>}
          <button type="button" disabled={busy} onClick={()=>void exportRecord(r.id)}>Download audited simulation</button>
          {!pending&&!disabled&&!r.decision&&r.actorIdentityId!==current.actorIdentityId&&<><label>Independent review reason <textarea maxLength={1000} value={reviewReason} disabled={busy} onChange={e=>setReviewReason(e.target.value)}/></label>
            <button type="button" disabled={busy||!reviewReason.trim()} onClick={()=>void submit({action:"DECIDE",rehearsalId:r.id,evidenceDigest:r.evidenceDigest,decision:"ACKNOWLEDGE_SIMULATION",reason:reviewReason})}>Acknowledge simulation only</button>
            <button type="button" disabled={busy||!reviewReason.trim()} onClick={()=>void submit({action:"DECIDE",rehearsalId:r.id,evidenceDigest:r.evidenceDigest,decision:"RETURN_FOR_FOLLOWUP",reason:reviewReason})}>Return for follow-up</button>
          </>}
        </article>)}
        <button type="button" disabled={busy||page===1} onClick={()=>{setSnapshot(null);setPage(n=>n-1);}}>Previous</button> Page {page} <button type="button" disabled={busy||!current.hasMore} onClick={()=>{setSnapshot(null);setPage(n=>n+1);}}>Next</button>
      </>}
    </div>}
  </details>;
}
