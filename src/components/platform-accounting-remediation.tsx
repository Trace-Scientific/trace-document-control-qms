"use client";

import { useEffect,useState } from "react";
import type { CaseScope } from "@/lib/platform/quickbooks-exception-cases";
import type { RemediationHistory,RemediationPreview,RemediationSnapshot } from "@/lib/platform/quickbooks-remediation";
import { submitWorkspaceChange } from "@/lib/workspace-submission";
import { downloadCommercialCsvFile } from "@/lib/platform/commercial-csv";
const endpoint="/api/platform/accounting/quickbooks/remediation";
const label=(v:string)=>v.replaceAll("_"," ").toLowerCase();
const date=(v:Date|string|null|undefined)=>v?new Date(v).toLocaleString():"—";
async function load<T>(url:string,signal?:AbortSignal):Promise<T>{
  const response=await fetch(url,{cache:"no-store",signal});const body=await response.json();
  if(!response.ok)throw new Error(body.error??"Remediation evidence unavailable");return body.data;
}
const controlLabels:Record<string,string>={
  OPEN_ASSIGNED_CASE_REQUIRED:"Open assigned case required",ELIGIBLE_ACCOUNTING_OWNER_REQUIRED:"Reassign to an eligible accounting manager",
  NEWER_STATEMENT_COMPARISON_REQUIRED:"Record a newer complete statement comparison",COMPLETE_CLEAN_STATEMENT_REQUIRED:"Latest statement must be complete with no discrepancies",
  FOLLOWUP_MAPPING_EVIDENCE_STALE:"Latest statement no longer matches current local mapping evidence",EXACT_CLEAN_TRANSACTION_MATCH_REQUIRED:"Original transaction must appear as an exact clean match",
  PENDING_STATEMENT_PLAN_DECISION:"Complete pending statement plan decision first",PENDING_SIMULATION_REVIEW:"Complete independent simulation review first",ACKNOWLEDGED_CURRENT_CASE_SIMULATION_REQUIRED:"Current independently acknowledged simulation required",
  STATEMENT_AFTER_SIMULATION_REVIEW_REQUIRED:"Record a complete recheck after the simulation review",SUCCESSFUL_CUSTOMER_EXPORT_AND_MAPPING_REQUIRED:"Exact export job must have succeeded with a current customer mapping"
};
function PacketSummary({snapshot:s}:{snapshot:RemediationSnapshot}){
  return <div>
    <p><strong>{s.ready?"Local evidence ready for independent review":"Remediation evidence held"}</strong> · {label(s.method)}</p>
    <p>Original {s.sourceKind==="STATEMENT_EXCEPTION"?"statement row "+s.ordinal:label(s.sourceState)} · {s.sourceFlags.map(label).join(" · ")||"No active export flag"}</p>
    {s.followup&&<p>Latest comparison {s.followup.id} · {date(s.followup.recordedAt)} · {s.followup.exceptionCount} discrepancies · {label(s.followup.coverage)}</p>}
    {s.followupRow&&<p>Exact recheck row {s.followupRow.ordinal} · provided and local {s.followupRow.sourceCurrency} {((s.followupRow.sourceCents??0)/100).toFixed(2)}</p>}
    {s.rehearsalId&&<p>Reviewed simulation {s.rehearsalId}</p>}
    {s.blockers.length>0&&<ul>{s.blockers.map(b=><li key={b}>{controlLabels[b]??label(b)}</li>)}</ul>}
    <p>Local evidence only. No ledger mutation, provider request, or confirmation of external correction.</p>
    <p>Evidence SHA-256: <code>{s.evidenceDigest}</code></p>
  </div>;
}
export function AccountingRemediationPanel({scope,disabled,canPrepare,version,onChanged}:{scope:CaseScope;disabled:boolean;canPrepare:boolean;version:number;onChanged:()=>void}){
  const [opened,setOpened]=useState(false),[method,setMethod]=useState(scope.sourceKind==="CUSTOMER_EXPORT"?"EXPORT_RECOVERY":"STATEMENT_RECHECK"),
    [preview,setPreview]=useState<RemediationPreview|null>(null),[history,setHistory]=useState<RemediationHistory|null>(null),[refresh,setRefresh]=useState(0),[page,setPage]=useState(1),
    [loaded,setLoaded]=useState(""),[reason,setReason]=useState(""),[reviewReason,setReviewReason]=useState(""),[confirmed,setConfirmed]=useState(false),
    [busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
  const base=new URLSearchParams({...scope,ordinal:String(scope.ordinal)}).toString(),key=base+":"+version+":"+refresh+":"+page;
  const current=loaded===key?history:null;
  useEffect(()=>{
    if(!opened)return;const ac=new AbortController();
    void load<RemediationHistory>(endpoint+"?"+base+"&mode=history&page="+page,ac.signal).then(d=>{if(!ac.signal.aborted){setHistory(d);setLoaded(key);}},
      e=>{if(!ac.signal.aborted){setHistory(null);setLoaded(key);setError(e.message);}});
    return()=>ac.abort();
  },[opened,base,key,page]);
  async function previewEvidence(){
    setBusy(true);setPreview(null);setError("");setConfirmed(false);
    try{setPreview(await load<RemediationPreview>(endpoint+"?"+base+"&mode=preview&method="+method));}
    catch(e){setError(e instanceof Error?e.message:"Preview unavailable");}finally{setBusy(false);}
  }
  async function mutate(payload:object){
    if(disabled||busy)return;setBusy(true);setError("");setMessage("");
    const result=await submitWorkspaceChange(endpoint,{...scope,...payload,submissionKey:crypto.randomUUID(),confirmed:true},"Remediation action not recorded");
    setBusy(false);setPreview(null);setConfirmed(false);setPage(1);setRefresh(r=>r+1);
    if(result.status==="saved"){setReason("");setReviewReason("");setMessage("Remediation evidence recorded. Original records are unchanged.");onChanged();}
    else setMessage(result.status==="rejected"?result.message:"Save could not be confirmed. Review the refreshed history before retrying.");
  }
  async function exportPacket(id:string){
    setBusy(true);setError("");try{
      const res=await fetch(endpoint+"?"+base+"&mode=record&packetId="+id+"&format=csv",{cache:"no-store"});
      if(!res.ok)throw new Error((await res.json()).error??"Remediation download unavailable");
      downloadCommercialCsvFile("trace-qms-accounting-remediation.csv",await res.blob());
    }catch(e){setError(e instanceof Error?e.message:"Download unavailable");}finally{setBusy(false);}
  }
  return <details className="workspace-disclosure" onToggle={e=>{if(e.currentTarget.open)setOpened(true);}}>
    <summary>Remediation verification and correction handoff</summary>
    {opened&&<div className="workspace-disclosure-content">
      <p>Capture a newer clean local recheck or successful mapped customer export, then ask a different accounting manager to verify it. A reviewed handoff does not prove a correction was executed in QuickBooks.</p>
      {error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}
      <button type="button" disabled={busy} onClick={()=>{setPreview(null);setPage(1);setRefresh(n=>n+1);}}>Refresh remediation evidence</button>
      {current&&page===1&&<>
        {scope.sourceKind==="STATEMENT_EXCEPTION"&&<label>Evidence method <select value={method} disabled={busy} onChange={e=>{setMethod(e.target.value);setPreview(null);setConfirmed(false);}}><option value="STATEMENT_RECHECK">New complete statement recheck</option><option value="CORRECTION_HANDOFF">Recheck after reviewed correction simulation</option></select></label>}
        <button type="button" disabled={busy} onClick={()=>void previewEvidence()}>Evaluate current evidence</button>
        {preview&&<><PacketSummary snapshot={preview.snapshot}/>
          {canPrepare&&!disabled&&preview.snapshot.ready&&(!preview.latest||preview.latest.decisionId)&&!(preview.latest?.decision==="VERIFY_LOCAL_EVIDENCE"&&preview.latest.evidenceDigest===preview.snapshot.evidenceDigest)&&
            <form onSubmit={e=>{e.preventDefault();if(confirmed)void mutate({action:"PREPARE",method,expectedSequence:preview.latest?.sequence??0,evidenceDigest:preview.snapshot.evidenceDigest,reason});}}>
              <label>Remediation documentation <textarea required maxLength={1000} value={reason} disabled={busy} onChange={e=>setReason(e.target.value)}/></label>
              <label><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> I confirm this is local recheck evidence, not authorization to execute a correction.</label>
              <button type="submit" disabled={busy||!reason.trim()||!confirmed}>Prepare for independent review</button>
            </form>}
        </>}
      </>}
      {current&&<>
        <h5>Recorded remediation packets</h5>{!current.rows.length&&<p>No remediation packets recorded.</p>}
        {current.rows.map(p=><article key={p.id}>
          <h5>Revision {p.sequence} · {p.decision?label(p.decision.decision):"awaiting independent review"}</h5>
          <p>{date(p.recordedAt)} · {p.reason}</p><PacketSummary snapshot={p.snapshot}/>
          {p.decision?<p>Decision recorded {date(p.decision.recordedAt)} · {p.decision.reason}. Re-evaluate current evidence before relying on historical verification.</p>:!disabled&&<>
            <label>Review reason <textarea maxLength={1000} value={reviewReason} disabled={busy} onChange={e=>setReviewReason(e.target.value)}/></label>
            {p.actorIdentityId!==current.actorIdentityId?
              <><button type="button" disabled={busy||!reviewReason.trim()} onClick={()=>void mutate({action:"DECIDE",packetId:p.id,evidenceDigest:p.evidenceDigest,decision:"VERIFY_LOCAL_EVIDENCE",reason:reviewReason})}>Verify current local evidence</button>
              <button type="button" disabled={busy||!reviewReason.trim()} onClick={()=>void mutate({action:"DECIDE",packetId:p.id,evidenceDigest:p.evidenceDigest,decision:"RETURN_FOR_FOLLOWUP",reason:reviewReason})}>Return for follow-up</button></>:
              p.actorMembershipId===current.actorMembershipId&&<button type="button" disabled={busy||!reviewReason.trim()} onClick={()=>void mutate({action:"DECIDE",packetId:p.id,evidenceDigest:p.evidenceDigest,decision:"WITHDRAW",reason:reviewReason})}>Withdraw packet</button>}
          </>}
          <button type="button" disabled={busy} onClick={()=>void exportPacket(p.id)}>Download audited remediation packet</button>
        </article>)}
        <button type="button" disabled={busy||page===1} onClick={()=>{setPreview(null);setPage(n=>n-1);}}>Previous</button> Page {page} <button type="button" disabled={busy||!current.hasMore} onClick={()=>{setPreview(null);setPage(n=>n+1);}}>Next</button>
      </>}
      {loaded!==key&&<p role="status">Loading remediation evidence…</p>}
    </div>}
  </details>;
}
