"use client";
import Link from "next/link";
import { useEffect,useRef,useState,type FormEvent,type MouseEvent } from "react";
import type { LotAccountabilityDetail } from "@/lib/inventory/lot-accountability";
import { lotStatusLabels } from "@/lib/inventory/lot-register";

type Action=(event:MouseEvent<HTMLButtonElement>)=>void;
export function LotAccountabilityRecord({detail,canManage,busy,onSave,onReview,onHistory,onStock}:{detail:LotAccountabilityDetail;canManage:boolean;busy:boolean;
  onSave:(event:FormEvent<HTMLFormElement>)=>void;onReview?:Action;onHistory:Action;onStock:()=>void}){
  const current=detail.history[0],owners=detail.owners.filter(owner=>owner.id!==current?.ownerUserId);
  return <>
    <p><strong>Lot status:</strong> {lotStatusLabels[detail.lotStatus]}</p>
    <p><strong>Current work:</strong> {detail.stage}</p>
    {detail.dueOn&&<p>Recorded expiry date: {detail.dueOn} UTC</p>}
    <p><strong>Accountable owner:</strong> {current?.ownerName??"Unassigned"}{current&&!current.ownerActive&&" · unavailable"}</p>
    <div className="module-action-row">
      {onReview&&canManage&&detail.canManage&&<button type="button" disabled={busy} onClick={onReview}>Review disposition</button>}
      <button type="button" className="secondary-button" disabled={busy} onClick={onHistory}>Disposition history</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onStock}>View stock</button>
    </div>
    {detail.qualityClosurePending&&<p>Acceptance remains blocked until linked signed quality closure is recorded.</p>}
    {!!detail.openImpacts&&<section aria-label="Unresolved recall impacts">
      <h4>Open recall impacts ({detail.openImpacts})</h4>
      {detail.canOpenImpacts?<><ul>{detail.impacts.map(impact=><li key={impact.id}><Link href={"/?"+new URLSearchParams({operationalSource:"MATERIAL_RECALL_IMPACT",sourceId:impact.id})+"#operational-workspaces"}>{impact.reference} · review impact</Link></li>)}</ul>
        {detail.openImpacts>detail.impacts.length&&<p>Showing the earliest {detail.impacts.length} open impacts. Use <Link href="/?operationalSource=MATERIAL_RECALL_IMPACT#operational-workspaces">operational quality follow-up</Link> for the remaining records.</p>}</>:<p>Recall review requires separate Quality Event read access.</p>}
    </section>}
    {detail.eligible&&detail.canManage&&canManage&&<details className="workspace-disclosure"><summary>{current?"Reassign lot owner":"Assign lot owner"}</summary>
      <form className="admin-form" onSubmit={onSave}><fieldset disabled={busy}>
        <label>Accountable owner<select name="ownerUserId" required defaultValue=""><option value="">Select an active user</option>
          {owners.map(owner=><option key={owner.id} value={owner.id}>{owner.firstName} {owner.lastName} ({owner.id.slice(0,8)})</option>)}</select></label>
        <label>Assignment reason<textarea name="reason" required maxLength={1000}/></label>
        <button type="submit" disabled={!owners.length}>{busy?"Saving assignment…":"Record owner assignment"}</button>
      </fieldset></form>
      <p>Assignment does not change lot status, stock availability, acceptance evidence or permissions.</p>
    </details>}
    {!!detail.history.length&&<details className="workspace-disclosure"><summary>Assignment history (most recent 50)</summary><ul>
      {detail.history.map(entry=><li key={entry.version}>Revision {entry.version} · {entry.ownerName} · {entry.reason} · Recorded by {entry.actorName} · <time dateTime={entry.recordedAt}>{entry.recordedAt}</time></li>)}
    </ul></details>}
  </>;
}

export function InventoryLotAccountability({lotId,lotNumber,material,canManage,disabled,refreshVersion,close,onReview,onHistory,onStock}:{
  lotId:string;lotNumber:string;material?:string;canManage:boolean;disabled:boolean;refreshVersion:number;close:()=>void;onReview?:Action;onHistory:Action;onStock:()=>void}){
  const [result,setResult]=useState<{key:string;detail:LotAccountabilityDetail}|null>(null),[failure,setFailure]=useState<{key:string;message:string}|null>(null);
  const [notice,setNotice]=useState(""),[revision,setRevision]=useState(0),[busy,setBusy]=useState(false);
  const inFlight=useRef(false),heading=useRef<HTMLHeadingElement>(null);
  const url="/api/inventory/lots/"+encodeURIComponent(lotId)+"/accountability",key=url+":"+refreshVersion+":"+revision;
  const detail=result?.key===key?result.detail:null,error=failure?.key===key?failure.message:"";
  useEffect(()=>{heading.current?.focus();},[lotId]);
  useEffect(()=>{
    const controller=new AbortController();
    void fetch(url,{cache:"no-store",signal:controller.signal}).then(async response=>{
      if(!response.ok)throw Error("Lot accountability unavailable");
      const body=await response.json();if(!controller.signal.aborted){setResult({key,detail:body.data});setFailure(null);}
    }).catch(()=>{if(!controller.signal.aborted){setResult(null);setFailure({key,message:"Unable to load lot accountability."});}});
    return ()=>controller.abort();
  },[url,key]);
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!detail?.eligible||!detail.canManage||!canManage||disabled||inFlight.current)return;
    const fields=new FormData(event.currentTarget);inFlight.current=true;setBusy(true);setNotice("");
    try{
      const response=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
        ownerUserId:fields.get("ownerUserId"),reason:fields.get("reason"),expectedVersion:detail.history[0]?.version??0,
      })});
      const body=await response.json().catch(()=>null);
      setNotice(response.ok&&body?.data?.version?"Lot owner assignment recorded.":(body?.error??"Assignment outcome unconfirmed.")+" Review the refreshed history before retrying.");
    }catch{setNotice("Assignment outcome unconfirmed. Review the refreshed history before retrying.");}
    finally{inFlight.current=false;setBusy(false);setRevision(v=>v+1);}
  }
  return <section className="module-section-stack" aria-labelledby="lot-accountability-heading">
    <div className="section-heading"><h3 id="lot-accountability-heading" ref={heading} tabIndex={-1}>Lot review and accountability · {material?material+" · ":""}{lotNumber}</h3>
      <button type="button" className="secondary-button" disabled={busy} onClick={close}>Close lot review</button></div>
    {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}
    <button type="button" className="secondary-button" disabled={busy||disabled} onClick={()=>{setNotice("");setRevision(r=>r+1);}}>Refresh lot review</button>
    {detail?<LotAccountabilityRecord key={detail.history[0]?.version??0} detail={detail} canManage={canManage} busy={busy||disabled}
      onSave={save} onReview={onReview} onHistory={onHistory} onStock={onStock}/>:!error?<p role="status">Loading lot accountability…</p>:null}
  </section>;
}
