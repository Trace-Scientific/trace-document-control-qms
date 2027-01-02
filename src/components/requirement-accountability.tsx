"use client";
import { useEffect,useRef,useState,type FormEvent } from "react";
import type { RequirementAccountabilityDetail } from "@/lib/audits/requirement-accountability";

export function RequirementAccountabilityRecord({detail,locked,onSave}:{detail:RequirementAccountabilityDetail;locked:boolean;onSave:(event:FormEvent<HTMLFormElement>)=>void}){
  const current=detail.history[0],owners=detail.owners.filter(owner=>owner.id!==current?.ownerUserId);
  return <>
    <p><strong>Accountable owner:</strong> {current?.ownerName??"Unassigned"}{current&&!current.ownerActive&&" · unavailable"}</p>
    <p><strong>Current work:</strong> {detail.stage}</p>
    {detail.active&&<>
      <p>Current evidence files: {detail.currentEvidenceCount}</p>
      {detail.nextExpiry&&<p>Next recorded evidence expiration: <time dateTime={detail.nextExpiry}>{detail.nextExpiry.replace("T"," ").replace("Z"," UTC")}</time></p>}
    </>}
    {detail.active&&detail.canManage&&<details className="workspace-disclosure">
      <summary>{current?"Reassign requirement owner":"Assign requirement owner"}</summary>
      <form className="admin-form" onSubmit={onSave}><fieldset disabled={locked}>
        <label>Accountable owner<select name="ownerUserId" defaultValue="" required>
          <option value="">Select an active user</option>
          {owners.map(owner=><option key={owner.id} value={owner.id}>{owner.firstName} {owner.lastName} ({owner.id.slice(0,8)})</option>)}
        </select></label>
        <label>Assignment reason<textarea name="reason" required maxLength={1000}/></label>
        <button type="submit" disabled={!owners.length}>Record owner assignment</button>
      </fieldset></form>
      <p>Assignments do not change evidence, internal assessment findings or accreditation status.</p>
    </details>}
    {!!detail.history.length&&<details className="workspace-disclosure"><summary>Assignment history (most recent 50)</summary>
      <ul>{detail.history.map(entry=><li key={entry.version}>Revision {entry.version} · {entry.ownerName} · {entry.reason} · Recorded by {entry.actorName} · <time dateTime={entry.recordedAt}>{entry.recordedAt}</time></li>)}</ul>
    </details>}
  </>;
}

export function RequirementAccountability({requirementId,refreshVersion,locked}:{requirementId:string;refreshVersion:number;locked:boolean}){
  const [result,setResult]=useState<{key:string;detail:RequirementAccountabilityDetail}|null>(null);
  const [failure,setFailure]=useState<{key:string;message:string}|null>(null);
  const [revision,setRevision]=useState(0),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
  const saving=useRef(false),url="/api/audits/requirement-evidence/"+encodeURIComponent(requirementId)+"/accountability";
  const key=url+":"+refreshVersion+":"+revision,detail=result?.key===key?result.detail:null,error=failure?.key===key?failure.message:"";
  useEffect(()=>{
    const controller=new AbortController();
    void fetch(url,{cache:"no-store",signal:controller.signal}).then(async response=>{
      if(!response.ok)throw Error("Requirement accountability unavailable");
      const body=await response.json();if(!controller.signal.aborted){setResult({key,detail:body.data});setFailure(null);}
    }).catch(()=>{if(!controller.signal.aborted){setResult(null);setFailure({key,message:"Unable to load evidence follow-up."});}});
    return ()=>controller.abort();
  },[url,key]);
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!detail?.active||!detail.canManage||locked||saving.current)return;
    const fields=new FormData(event.currentTarget);saving.current=true;setBusy(true);setNotice("");
    try{
      const response=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
        ownerUserId:fields.get("ownerUserId"),reason:fields.get("reason"),expectedVersion:detail.history[0]?.version??0,
      })});
      const body=await response.json().catch(()=>null);
      setNotice(response.ok&&body?.data?.version?"Requirement owner assignment recorded.":(body?.error??"Assignment outcome unconfirmed.")+" Review refreshed history before retrying.");
    }catch{setNotice("Assignment outcome unconfirmed. Review refreshed history before retrying.");}
    finally{saving.current=false;setBusy(false);setRevision(value=>value+1);}
  }
  return <section aria-label="Requirement accountability">
    <h6>Evidence follow-up</h6>
    {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}
    <button type="button" className="secondary-button" disabled={busy||locked} onClick={()=>{setNotice("");setRevision(v=>v+1);}}>Refresh evidence follow-up</button>
    {detail?<RequirementAccountabilityRecord key={detail.history[0]?.version??0} detail={detail} locked={busy||locked} onSave={save}/>:!error?<p role="status">Loading evidence follow-up…</p>:null}
  </section>;
}
