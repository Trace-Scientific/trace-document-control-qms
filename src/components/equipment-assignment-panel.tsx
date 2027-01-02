"use client";
import { useEffect,useRef,useState,type FormEvent } from "react";
import type { EquipmentAssignmentDetail } from "@/lib/equipment/assignment";

export function EquipmentAssignmentRecord({detail,canManage,busy,onSave}:{detail:EquipmentAssignmentDetail;canManage:boolean;busy:boolean;onSave:(event:FormEvent<HTMLFormElement>)=>void}){
  const current=detail.history[0];
  return <section aria-label="Equipment accountability">
    <p><strong>Accountable owner:</strong> {current?.ownerName??"Unassigned"}{current&&!current.ownerActive&&" (inactive)"}</p>
    {detail.eligible&&canManage&&<details className="workspace-disclosure"><summary>{current?"Reassign equipment":"Assign equipment"}</summary>
      <form className="admin-form" onSubmit={onSave}>
        <fieldset disabled={busy}>
          <label>Accountable owner<select name="ownerUserId" required defaultValue={current?.ownerActive?current.ownerUserId:""}>
            <option value="">Select an active user</option>{detail.owners.map(owner=><option key={owner.id} value={owner.id}>{owner.firstName} {owner.lastName} ({owner.id.slice(0,8)})</option>)}
          </select></label>
          <label>Assignment reason<textarea name="reason" required maxLength={1000}/></label>
          <button type="submit" disabled={!detail.owners.length}>{busy?"Saving assignment…":"Record assignment"}</button>
        </fieldset>
      </form>
    </details>}
    {detail.history.length>0&&<details className="workspace-disclosure"><summary>Assignment history</summary><ul>
      {detail.history.map(entry=><li key={entry.version}>Revision {entry.version} · {entry.ownerName} · {entry.reason} · Recorded by {entry.actorName} · <time dateTime={entry.recordedAt}>{new Date(entry.recordedAt).toLocaleString()}</time></li>)}
    </ul></details>}
  </section>;
}

export function EquipmentAssignmentPanel({equipmentId,canManage,onChanged}:{equipmentId:string;canManage:boolean;onChanged:()=>void}){
  const [detail,setDetail]=useState<EquipmentAssignmentDetail|null>(null),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const [revision,setRevision]=useState(0),[busy,setBusy]=useState(false);const inFlight=useRef(false);
  const url="/api/equipment/"+encodeURIComponent(equipmentId)+"/assignment";
  useEffect(()=>{
    const controller=new AbortController();
    fetch(url,{cache:"no-store",signal:controller.signal}).then(async response=>{
      if(!response.ok)throw Error("Equipment assignment unavailable");
      const {data}=await response.json();
      if(!controller.signal.aborted)setDetail(data);
    }).catch(()=>{if(!controller.signal.aborted){setError("Unable to load equipment assignment.");setDetail(null);}});
    return ()=>controller.abort();
  },[url,revision]);
  useEffect(()=>{
    function changed(event:Event){
      if((event as CustomEvent<{equipmentId?:string}>).detail?.equipmentId===equipmentId)setRevision(r=>r+1);
    }
    window.addEventListener("qms:equipment-changed",changed);return ()=>window.removeEventListener("qms:equipment-changed",changed);
  },[equipmentId]);
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!detail||!canManage||!detail.eligible||inFlight.current)return;
    const fields=new FormData(event.currentTarget);inFlight.current=true;setBusy(true);setError("");setNotice("");
    try {
      const response=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
        ownerUserId:fields.get("ownerUserId"),reason:fields.get("reason"),expectedVersion:detail.history[0]?.version??0,
      })});
      if(!response.ok){const payload=await response.json().catch(()=>null);setError(payload?.error??"Unable to save assignment.");}
      else {setNotice("Equipment assignment recorded.");onChanged();}
    }catch{setError("Unable to confirm the save. Review the assignment history before retrying.");}
    finally{inFlight.current=false;setBusy(false);setRevision(r=>r+1);}
  }
  return <>
    {error&&<p role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
    {detail?<EquipmentAssignmentRecord key={detail.history[0]?.version??0} detail={detail} canManage={canManage} busy={busy} onSave={save}/>:!error?<p role="status">Loading equipment accountability…</p>:null}
  </>;
}
