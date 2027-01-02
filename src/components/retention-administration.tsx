"use client";

import { useRef, useState, type FormEvent } from "react";
import { submitWorkspaceChange } from "@/lib/workspace-submission";
import { retentionLabels } from "./record-retention-panel";

type Policy = { id: string; recordType: string; jurisdiction: string | null; retentionDays: number; active: boolean };
type Hold = { id: string; entityType: string; entityId: string; reason: string; status: string; createdAt: string; releasedAt: string | null; releaseReason: string | null };
type Status="ALL"|"ACTIVE"|"RELEASED";
type Payload = { policies: Policy[]; holds: Hold[];holdTotal:number;page:number;pageSize:number;hasMore:boolean };
type Disposition = { entityType: string; entityId: string; state: "HELD" | "RETAINED" | "ELIGIBLE"; activeHoldIds: string[]; retentionPolicyIds: string[]; retentionEligibleAt: string | null };
const entityTypes=["Document","DocumentVersion","FileObject","QualityRecord"] as const;
const date=(value:string)=>new Date(value).toLocaleString(undefined,{timeZone:"UTC"})+" UTC";

export function RetentionAdministration() {
  const [open,setOpen]=useState(false),[data,setData]=useState<Payload|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const [disposition,setDisposition]=useState<Disposition|null>(null),[holdStatus,setHoldStatus]=useState<Status>("ACTIVE"),[page,setPage]=useState(1);
  const [policyKind,setPolicyKind]=useState("Document"),[release,setRelease]=useState(""),[toggle,setToggle]=useState("");
  const pending=useRef(false);
  const launcher=useRef<HTMLButtonElement>(null);
  const blocked=busy||!data;
  async function readList(nextStatus:Status,nextPage:number){
    const read=async(p:number)=>{
      const response=await fetch("/api/retention?"+new URLSearchParams({holdStatus:nextStatus,page:String(p)}),{cache:"no-store"});
      if(!response.ok)throw Error(response.status===403?"Retention administration access denied.":"Unable to load retention controls.");
      return (await response.json()).data as Payload;
    };
    try{
      let payload=await read(nextPage);
      const last=Math.min(1000000,Math.max(1,Math.ceil(payload.holdTotal/payload.pageSize)));
      if(nextPage>last)payload=await read(last);
      setData(payload);setPage(payload.page);return true;
    }catch(problem){setData(null);setError(problem instanceof Error?problem.message:"Unable to load retention controls.");return false;}
  }
  async function load(nextStatus=holdStatus,nextPage=page){
    if(pending.current)return;
    pending.current=true;setBusy(true);setError("");setHoldStatus(nextStatus);setPage(nextPage);setRelease("");setToggle("");setDisposition(null);setData(null);
    try{await readList(nextStatus,nextPage);}finally{pending.current=false;setBusy(false);}
  }
  async function command(payload:object,success:string){
    if(pending.current||!data)return false;
    pending.current=true;setBusy(true);setError("");setNotice("");
    try{
      const result=await submitWorkspaceChange("/api/retention",payload,"Retention change rejected.");
      if(result.status==="rejected"){setError(result.message);return false;}
      if(result.status==="unconfirmed"){
        setData(null);setDisposition(null);setError("Change could not be confirmed. Refresh and verify the current controls before retrying.");return false;
      }
      setDisposition(null);setRelease("");setToggle("");
      setNotice(success);
      await readList(holdStatus,page);
      return true;
    }finally{pending.current=false;setBusy(false);}
  }
  async function addPolicy(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=event.currentTarget,fields=new FormData(form);
    const recordType=policyKind==="SpecificQualityRecord"?"QualityRecord:"+String(fields.get("recordCode")).trim().toUpperCase():policyKind;
    if(await command({operation:"CREATE_POLICY",recordType,jurisdiction:String(fields.get("jurisdiction")||"")||null,retentionDays:Number(fields.get("retentionDays"))},"Retention policy created with audit evidence."))form.reset();
  }
  async function addHold(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=event.currentTarget,fields=new FormData(form);
    if(await command({operation:"CREATE_HOLD",entityType:String(fields.get("entityType")),entityId:String(fields.get("entityId")).trim(),reason:String(fields.get("reason"))},"Legal hold placed with audit evidence."))form.reset();
  }
  async function checkDisposition(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(pending.current)return;
    const fields=new FormData(event.currentTarget);
    pending.current=true;setBusy(true);setError("");setDisposition(null);
    try{
      const response=await fetch("/api/retention?"+new URLSearchParams({entityType:String(fields.get("entityType")),entityId:String(fields.get("entityId")).trim()}),{cache:"no-store"});
      const body=await response.json().catch(()=>null);
      if(!response.ok)throw Error(body?.error??"Disposition status could not be evaluated.");
      setDisposition(body.data);
    }catch(problem){setError(problem instanceof Error?problem.message:"Disposition status unavailable.");}
    finally{pending.current=false;setBusy(false);}
  }
  return <>
    <button ref={launcher} type="button" onClick={()=>{setOpen(true);setNotice("");setDisposition(null);void load("ACTIVE",1);}}>Retention &amp; legal holds</button>
    {open&&<div className="modal-backdrop" role="presentation"><div className="modal detail-modal" role="dialog" aria-modal="true" aria-labelledby="retention-administration-heading">
      <div className="modal-head"><div><h2 id="retention-administration-heading">Retention &amp; legal holds</h2><p>Set preservation controls. No action here deletes records or files.</p></div>
        <button type="button" disabled={busy} aria-label="Close retention administration" onClick={()=>{setOpen(false);launcher.current?.focus();}}>×</button></div>
      <div className="detail-body">
        {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
        <button type="button" disabled={busy} onClick={()=>void load()}>Refresh controls</button>
        <div className="template-layout">
          <form className="approval-box" onSubmit={addPolicy}>
            <strong>Create retention policy</strong>
            <label>Record type<select value={policyKind} disabled={blocked} onChange={event=>setPolicyKind(event.target.value)}>
              {entityTypes.map(type=><option key={type}>{type}</option>)}<option value="SpecificQualityRecord">Specific quality record type</option>
            </select></label>
            {policyKind==="SpecificQualityRecord"&&<label>Existing record type code<input name="recordCode" required maxLength={40} pattern="[A-Za-z0-9][A-Za-z0-9_-]{0,39}" disabled={blocked}/></label>}
            <label>Jurisdiction<input name="jurisdiction" maxLength={120} disabled={blocked}/></label>
            <label>Retention days<input name="retentionDays" type="number" min={1} max={36500} required disabled={blocked}/></label>
            <button type="submit" disabled={blocked}>Create policy</button>
          </form>
          <form className="approval-box" onSubmit={addHold}>
            <strong>Place legal hold</strong><p>For quality records, use the selected record&apos;s Manage panel to avoid entering its ID.</p>
            <label>Entity type<select name="entityType" disabled={blocked}>{entityTypes.map(type=><option key={type}>{type}</option>)}</select></label>
            <label>Exact record ID<input name="entityId" required disabled={blocked}/></label>
            <label>Preservation reason<textarea name="reason" required maxLength={500} disabled={blocked}/></label>
            <button type="submit" disabled={blocked}>Place hold</button>
          </form>
          <form className="approval-box" onSubmit={checkDisposition}>
            <strong>Check disposition status</strong>
            <label>Entity type<select name="entityType" disabled={busy}>{entityTypes.map(type=><option key={type}>{type}</option>)}</select></label>
            <label>Exact record ID<input name="entityId" required disabled={busy}/></label>
            <button type="submit" disabled={busy}>Evaluate</button>
            {disposition&&<div role="status"><strong>{retentionLabels[disposition.state==="ELIGIBLE"&&!disposition.retentionPolicyIds.length?"NO_POLICY":disposition.state]}</strong>
              <div>{disposition.activeHoldIds.length} active hold(s) · {disposition.retentionPolicyIds.length} matching policy/policies</div>
              <div>{disposition.retentionEligibleAt?"Policy date: "+date(disposition.retentionEligibleAt):"No matching active retention period."}</div>
              <p>Observation only; not approval for disposition.</p></div>}
          </form>
        </div>
        {data?<><h3>Retention policies</h3>
          {data.policies.length?<div className="table-wrap"><table><thead><tr><th>Record type</th><th>Jurisdiction</th><th>Days</th><th>Status</th><th>Action</th></tr></thead><tbody>
            {data.policies.map(p=><tr key={p.id}><th scope="row">{p.recordType}</th><td>{p.jurisdiction??"All jurisdictions"}</td><td>{p.retentionDays}</td><td>{p.active?"Active":"Inactive"}</td><td>
              {toggle===p.id?<><p>{p.active?"Deactivate":"Activate"} this policy? Current retention evaluations will change.</p>
                <button type="button" disabled={blocked} onClick={()=>void command({operation:"SET_POLICY_ACTIVE",policyId:p.id,active:!p.active},"Policy status changed with audit evidence.")}>Confirm {p.active?"deactivation":"activation"}</button>
                <button type="button" disabled={busy} onClick={()=>setToggle("")}>Cancel</button></>:<button type="button" disabled={blocked} onClick={()=>setToggle(p.id)}>{p.active?"Deactivate":"Activate"}</button>}</td></tr>)}
          </tbody></table></div>:<p>No retention policies configured.</p>}
          <h3>Legal holds</h3><label>Hold status<select value={holdStatus} disabled={busy} onChange={event=>void load(event.target.value as Status,1)}>
            <option value="ACTIVE">Active holds</option><option value="RELEASED">Released holds</option><option value="ALL">All holds</option></select></label>
          <p role="status">{data.holdTotal} matching holds · Page {page} of {Math.min(1000000,Math.max(1,Math.ceil(data.holdTotal/data.pageSize)))}</p>
          {data.holds.length?data.holds.map(h=><details key={h.id} className="workspace-disclosure">
            <summary>{h.entityType} · {h.status} · {date(h.createdAt)}</summary><dl><dt>Exact record ID</dt><dd>{h.entityId}</dd><dt>Preservation reason</dt><dd>{h.reason}</dd>
              {h.releasedAt&&<><dt>Released</dt><dd>{date(h.releasedAt)}</dd><dt>Release reason</dt><dd>{h.releaseReason}</dd></>}</dl>
            {h.status==="ACTIVE"&&(release===h.id?<form className="admin-form" onSubmit={event=>{event.preventDefault();void command({operation:"RELEASE_HOLD",holdId:h.id,reason:String(new FormData(event.currentTarget).get("reason"))},"Legal hold released with audit evidence.");}}>
              <label>Release reason<textarea name="reason" required maxLength={500} disabled={blocked}/></label><button type="submit" disabled={blocked}>Release selected hold</button><button type="button" disabled={blocked} onClick={()=>setRelease("")}>Cancel</button></form>
              :<button type="button" disabled={blocked} onClick={()=>setRelease(h.id)}>Review hold release</button>)}
          </details>):<p>No matching legal holds.</p>}
          <div className="module-action-row"><button type="button" disabled={busy||page<=1} onClick={()=>void load(holdStatus,page-1)}>Previous page</button>
            <button type="button" disabled={busy||!data.hasMore||page>=1000000} onClick={()=>void load(holdStatus,page+1)}>Next page</button></div>
        </>:busy?<p role="status">Loading retention controls…</p>:<p>Refresh controls before making changes.</p>}
      </div>
    </div></div>}
  </>;
}
