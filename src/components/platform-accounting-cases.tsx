"use client";

import { useEffect,useRef,useState } from "react";
import { AccountingRemediationPanel } from "./platform-accounting-remediation";
import type { CaseScope,CaseDetail,CaseMutation } from "@/lib/platform/quickbooks-exception-cases";
import type { CorrectionSnapshot,RehearsalHistory } from "@/lib/platform/quickbooks-correction-rehearsal";
import { downloadCommercialCsvFile } from "@/lib/platform/commercial-csv";
import { preferredAccountingCaseAction } from "@/lib/platform/accounting-case-workflow";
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
const initialDue=(days=1)=>{const d=new Date(Date.now()+days*86400000);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);};

export function AccountingCasePanel({scope,disabled,onChanged,onClose,initialAction,onBlocked}:{scope:CaseScope;disabled:boolean;onChanged:()=>void;onClose:()=>void;onBlocked:(blocked:boolean)=>void;initialAction?:"REASSIGN"|"ESCALATE"|"FOLLOW_UP"}){
  const [data,setData]=useState<CaseDetail|null>(null),[owners,setOwners]=useState<Owner[]>([]),[refresh,setRefresh]=useState(0),[childVersion,setChildVersion]=useState(0),[error,setError]=useState(""),[message,setMessage]=useState("");
  const [action,setAction]=useState<CaseMutation["action"]>("ASSIGN"),[owner,setOwner]=useState(""),[priority,setPriority]=useState<CaseMutation["priority"]>("NORMAL"),[dueAt,setDueAt]=useState(initialDue),[reason,setReason]=useState("");
  const [busy,setBusy]=useState(false),[before,setBefore]=useState<number|null>(null),[loaded,setLoaded]=useState("");
  const [pending,setPending]=useState<CaseMutation|null>(null),inFlight=useRef(false);
  const [remediationBlocked,setRemediationBlocked]=useState(false),[correctionBlocked,setCorrectionBlocked]=useState(false);
  const childBlocked=remediationBlocked||correctionBlocked;
  useEffect(()=>{onBlocked(busy||!!pending||childBlocked);return()=>onBlocked(false);},[busy,pending,childBlocked,onBlocked]);
  const base=scopeQuery(scope),query=base+"&mode=detail"+(before?"&before="+before:""),key=query+":"+refresh,current=loaded===key?data:null;
  useEffect(()=>{
    const ac=new AbortController();
    void load<CaseDetail>(endpoint+"?"+query,ac.signal).then(d=>{
      if(ac.signal.aborted)return;setData(d);setLoaded(key);setError("");
      if(!before){
        const preferred=preferredAccountingCaseAction(d,initialAction);
        setAction(preferred);setOwner("");
        setPriority(preferred==="ESCALATE"?(d.latest?.priority==="NORMAL"?"HIGH":d.latest?.priority??"HIGH"):d.latest?.priority??"NORMAL");
        setDueAt(initialDue());
      }
    },e=>{if(!ac.signal.aborted){setData(null);setLoaded(key);setError(e.message);}});
    if(!disabled)void load<Owner[]>(endpoint+"?"+new URLSearchParams({connectionId:scope.connectionId,mode:"owners"}),ac.signal)
      .then(o=>{if(!ac.signal.aborted)setOwners(o);},e=>{if(!ac.signal.aborted){setOwners([]);setError(e.message);}});
    return()=>ac.abort();
  },[query,key,before,scope.connectionId,disabled,initialAction]);
  const latest=current?.latest;
  const own=!!latest&&latest.ownerIdentityId===current?.actorIdentityId&&latest.ownerMembershipId===current?.actorMembershipId;
  const actions:CaseMutation["action"][]=!latest?["ASSIGN"]:latest.state==="ACKNOWLEDGED"?["REOPEN"]:current?.owner?.eligible===false?["REASSIGN"]:["REASSIGN","ESCALATE",...(own?["FOLLOW_UP","ACKNOWLEDGE"] as const:[])];
  const choose=["ASSIGN","REASSIGN","REOPEN"].includes(action);
  const selected=choose?owners.find(o=>ownerKey(o)===owner):latest?{identityId:latest.ownerIdentityId,membershipId:latest.ownerMembershipId}:undefined;
  const effectivePriority=action==="FOLLOW_UP"||action==="ACKNOWLEDGE"?latest?.priority??priority:priority;
  function reload(){setBefore(null);setRefresh(n=>n+1);}
  function childChanged(){setChildVersion(n=>n+1);onChanged();}
  async function submit(){
    if(!current||!selected||busy||disabled||pending||childBlocked||inFlight.current)return;
    const dt=action==="ACKNOWLEDGE"?null:new Date(dueAt);
    if(dt&&(!Number.isFinite(dt.getTime())||dt<=new Date())){setError("Choose a future follow-up time.");return;}
    await save({...scope,action,expectedSequence:latest?.sequence??0,sourceDigest:current.source.sourceDigest,
      submissionKey:crypto.randomUUID(),ownerIdentityId:selected.identityId,ownerMembershipId:selected.membershipId,priority:effectivePriority,dueAt:dt?.toISOString()??null,reason:reason.trim()});
  }
  async function save(input:CaseMutation){
    if(disabled||childBlocked||inFlight.current)return;inFlight.current=true;
    setBusy(true);setError("");setMessage("");
    try{
      const result=await submitWorkspaceChange(endpoint,input,"Case action not recorded");
      if(result.status==="saved"){
        setPending(null);setReason("");setMessage("Accounting case action recorded. Source evidence was not changed.");onChanged();
      }else if(result.status==="unconfirmed"){
        setPending(input);setMessage("Save could not be confirmed. Refresh history and retry the identical submission; a duplicate revision will not be created.");
      }else setMessage(result.message);
      reload();
    }finally{inFlight.current=false;setBusy(false);}
  }

  return <section className="workspace-disclosure-content">
    <h4>Accounting case</h4><button type="button" disabled={busy||!!pending||childBlocked} onClick={onClose}>Close case panel</button>
    <button type="button" disabled={busy||childBlocked} onClick={reload}>Refresh case evidence</button>
    {error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}{!current&&loaded!==key&&<p>Loading case…</p>}
    {pending&&<section aria-label="Unconfirmed case action">
      <p>Unconfirmed {label(pending.action)} · original revision {pending.expectedSequence}. A refreshed history is not proof of submission failure.</p>
      <button type="button" disabled={busy||disabled} onClick={()=>void save(pending)}>Retry same case action</button>
      <button type="button" disabled={busy} onClick={()=>{setPending(null);setMessage("Local retry control cleared. Inspect history before creating a new action.");reload();}}>Clear local retry control</button>
    </section>}
    {current&&<>
      <p>{current.source.label}{scope.ordinal?" · Row "+scope.ordinal:""} · {label(current.source.state)} · {current.source.flags.map(label).join(" · ")||"No current source flag"}</p>
      {latest?<p>{label(latest.state)} · {current.owner?.name??latest.ownerIdentityId}{current.owner?.eligible===false?" · owner access inactive":""} · {label(latest.priority)} · due {date(latest.dueAt)}</p>:<p>Unassigned</p>}
      {!disabled&&!before&&!pending&&!childBlocked&&(latest||current.source.active)&&<form onSubmit={e=>{e.preventDefault();void submit();}}>
        <label>Action <select value={action} disabled={busy} onChange={e=>{setAction(e.target.value as CaseMutation["action"]);setOwner("");if(e.target.value==="ESCALATE")setPriority(latest?.priority==="URGENT"?"URGENT":"HIGH");else setPriority(latest?.priority??"NORMAL");}}>{actions.map(a=><option key={a} value={a}>{label(a)}</option>)}</select></label>
        {choose&&<label>Accountable owner <select required disabled={busy} value={owner} onChange={e=>setOwner(e.target.value)}><option value="">Select active accounting owner</option>
          {owners.filter(o=>action!=="REASSIGN"||o.identityId!==latest?.ownerIdentityId||o.membershipId!==latest?.ownerMembershipId).map(o=><option key={ownerKey(o)} value={ownerKey(o)}>{o.name}</option>)}</select></label>}
        {choose&&owners.some(o=>o.identityId===current.actorIdentityId&&o.membershipId===current.actorMembershipId&&(action!=="REASSIGN"||!own))&&
          <button type="button" disabled={busy} onClick={()=>setOwner(current.actorIdentityId+":"+current.actorMembershipId)}>Assign to me</button>}
        {["ASSIGN","REASSIGN","REOPEN","ESCALATE"].includes(action)&&<label>Priority <select value={priority} disabled={busy} onChange={e=>setPriority(e.target.value as CaseMutation["priority"])}>{(["NORMAL","HIGH","URGENT"].filter(p=>action!=="ESCALATE"||p!=="NORMAL"&&(latest?.priority!=="URGENT"||p==="URGENT"))).map(p=><option key={p} value={p}>{label(p)}</option>)}</select></label>}
        {action!=="ACKNOWLEDGE"&&<label>Follow-up due (local time) <input required type="datetime-local" value={dueAt} disabled={busy} onChange={e=>setDueAt(e.target.value)}/></label>}
        {action!=="ACKNOWLEDGE"&&<div role="group" aria-label="Follow-up deadline shortcuts">{[1,3,7].map(days=><button type="button" key={days} disabled={busy} onClick={()=>setDueAt(initialDue(days))}>{days===1?"In 24 hours":"In "+days+" days"}</button>)}</div>}
        <label>Reason and next steps <textarea required maxLength={1000} value={reason} disabled={busy} onChange={e=>setReason(e.target.value)}/></label>
        <button type="submit" disabled={busy||!selected||!reason.trim()}>Record {label(action)}</button>
      </form>}
      <h5>Append-only case history</h5>{current.rows.map(r=><article key={r.id}><p>#{r.sequence} · {label(r.action)} · {label(r.priority)} · {date(r.recordedAt)}</p><p>{r.reason} · owner {r.ownerIdentityId} · actor {r.actorIdentityId} · due {date(r.dueAt)}</p></article>)}
      {before&&<button type="button" disabled={busy||!!pending||childBlocked} onClick={()=>setBefore(null)}>Latest history</button>}{current.nextBefore&&<button type="button" disabled={busy||!!pending||childBlocked} onClick={()=>setBefore(current.nextBefore)}>Older history</button>}
      {latest&&<AccountingRemediationPanel scope={scope} canPrepare={own&&latest.state==="OPEN"} disabled={disabled||busy||!!pending||!!before||correctionBlocked} version={refresh+childVersion} onChanged={childChanged} onBlocked={setRemediationBlocked}/>}
      {scope.sourceKind==="STATEMENT_EXCEPTION"&&latest&&<AccountingCorrectionPanel scope={scope} canPrepare={own&&latest.state==="OPEN"&&current.source.reviewAction==="APPROVE_PLAN"} disabled={disabled||busy||!!pending||!!before||remediationBlocked} version={refresh+childVersion} onChanged={childChanged} onBlocked={setCorrectionBlocked}/>}
    </>}
  </section>;
}
function Snapshot({s}:{s:CorrectionSnapshot}){
  const money=(v:number|null)=>v===null?"Unavailable":(v/100).toFixed(2)+" "+(s.invoice?.currency??"");
  return <><p>Current balance {money(s.beforeCents)} · Hypothetical balance {money(s.afterCents)} · Hypothetical change {money(s.deltaCents)}</p>
    {s.blockers.map(b=><p key={b}>{label(b)}</p>)}<p>Simulation only. Execution, ledger changes and provider requests are disabled.</p><p>Evidence SHA-256: <code>{s.evidenceDigest}</code></p></>;
}
function AccountingCorrectionPanel({scope,canPrepare,disabled,version,onChanged,onBlocked}:{scope:CaseScope;canPrepare:boolean;disabled:boolean;version:number;onChanged:()=>void;onBlocked:(blocked:boolean)=>void}){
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
  useEffect(()=>{onBlocked(busy||!!pending);return()=>onBlocked(false);},[busy,pending,onBlocked]);
  useEffect(()=>{
    if(!opened)return;const ac=new AbortController();
    void load<RehearsalHistory>(simulation+"?"+base+"&mode=history&page="+page,ac.signal).then(d=>{if(!ac.signal.aborted){setHistory(d);setLoaded(key);}},
      e=>{if(!ac.signal.aborted){setHistory(null);setLoaded(key);setError(e.message);}});
    return()=>ac.abort();
  },[opened,base,key,page]);
  async function preview(){if(disabled||busy||pending)return;setBusy(true);setError("");setSnapshot(null);setConfirmed(false);try{setSnapshot(await load<CorrectionSnapshot>(simulation+"?"+base+"&mode=preview&strategy="+method));setPreviewKey(evidenceKey);}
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
  async function exportRecord(id:string){if(busy)return;setBusy(true);setError("");try{await download(simulation+"?"+base+"&mode=record&rehearsalId="+id+"&format=csv","trace-qms-accounting-correction-simulation.csv");}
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
