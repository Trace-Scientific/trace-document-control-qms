"use client";
import Link from "next/link";
import { useRef,useState,type FormEvent } from "react";
import { sourceFollowUpUrl,requiresExplicitFollowUpSeverity,type QualityFollowUpSource,type QualitySourceFollowUp,type QualityFollowUpOptions,type QualityFollowUpReceipt } from "@/lib/quality/source-follow-up";

export function QualitySourceFollowUpControl({source,sourceId,followUp,canLink,locked,onChanged}:{
  source:QualityFollowUpSource;sourceId:string;followUp?:QualitySourceFollowUp|null;canLink:boolean;locked:boolean;onChanged:()=>void;
}){
  const [saved,setSaved]=useState<QualitySourceFollowUp|null>(null);
  const [opened,setOpened]=useState(false),[options,setOptions]=useState<QualityFollowUpOptions|null>(null);
  const [query,setQuery]=useState(""),[eventId,setEventId]=useState(""),[mode,setMode]=useState<"REUSE"|"CREATE"|"">("");
  const [severity,setSeverity]=useState("");
  const explicitSeverity=requiresExplicitFollowUpSeverity(source);
  const [reason,setReason]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const [unconfirmed,setUnconfirmed]=useState(false);
  const lock=useRef(false);
  const linked=followUp??saved;
  async function load(search:string){
    if(lock.current)return;
    lock.current=true;setBusy(true);setError("");
    try{
      const response=await fetch("/api/quality/follow-up?"+new URLSearchParams({source,sourceId,query:search}),{credentials:"same-origin",cache:"no-store"});
      const body=await response.json().catch(()=>null);
      if(!response.ok||!body?.data||!Array.isArray(body.data.candidates))throw new Error(body?.error??"Unable to load existing quality events.");
      const value:QualityFollowUpOptions=body.data;setOptions(value);setEventId("");setMode("");setSeverity("");setUnconfirmed(false);
      if(value.followUp){setSaved(value.followUp);onChanged();}
      else if(unconfirmed)setNotice("No existing link was found. Review the current events before linking again.");
    }catch(error){setError(error instanceof Error?error.message:"Unable to load existing quality events.");}
    finally{lock.current=false;setBusy(false);}
  }
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(lock.current||locked||unconfirmed||!options?.canLink||!mode||!reason.trim()||(mode==="REUSE"&&!eventId)||(mode==="CREATE"&&explicitSeverity&&!severity))return;
    lock.current=true;setBusy(true);setError("");setNotice("");
    try{
      const response=await fetch("/api/quality/follow-up",{method:"POST",credentials:"same-origin",headers:{"content-type":"application/json"},
        body:JSON.stringify({source,sourceId,operation:mode,reason,...(mode==="REUSE"?{eventId}:explicitSeverity?{severity}:{})})});
      const body=await response.json().catch(()=>null);
      const receipt=body?.data as QualityFollowUpReceipt|undefined;
      if(!response.ok){
        if(response.status>=500||response.status===408)throw new Error("Unconfirmed link");
        setError(body?.error??"Unable to link quality follow-up.");
        if(response.status===409)setUnconfirmed(true);
        return;
      }
      if(!receipt?.followUp?.eventId||(mode==="REUSE"&&receipt.followUp.eventId!==eventId))throw new Error("Unconfirmed link");
      setSaved(receipt.followUp);setOpened(false);setReason("");setNotice(receipt.created?"Quality event created and linked.":receipt.linked?"Existing quality event linked.":"Existing link recovered.");
      onChanged();
    }catch{setUnconfirmed(true);setError("The link outcome is unconfirmed. Check the existing link before retrying.");}
    finally{lock.current=false;setBusy(false);}
  }
  if(linked)return <div className="notice">
    <strong>Linked quality follow-up</strong>
    <p><Link href={sourceFollowUpUrl(linked.eventId)}>{linked.eventNumber} · Open quality event &amp; CAPA</Link></p>
    <p>{linked.status.replaceAll("_"," ")} · {linked.openActions} open CAPA · {linked.awaitingEffectiveness} awaiting passing check · {linked.totalActions} total</p>
    {linked.signedClosed?<p>Signed closure recorded.</p>:<p>{source==="VALIDATION_RESULT"||source==="QA_MEASUREMENT"||source==="EQUIPMENT_SERVICE"||source==="SUPPLIER_QUALIFICATION"||source==="MATERIAL_LOT_DISPOSITION"?"Complete and verify corrective work in the linked event. The original source evidence remains unchanged.":"Complete and verify corrective work in the linked event before completing this source record."}</p>}
    {notice&&<p role="status">{notice}</p>}
  </div>;
  if(!canLink)return null;
  return <div className="module-section-stack">
    {!opened?<button type="button" className="secondary-button" disabled={locked} onClick={()=>{setOpened(true);void load("");}}>Link or create quality follow-up</button>:<>
      <h5>Use one quality event and CAPA record</h5>
      <p>Search for the existing event first. Create a new event only if no existing record covers this issue.</p>
      {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}{busy&&<p role="status">Checking quality follow-up…</p>}
      <form className="admin-form" onSubmit={event=>{event.preventDefault();void load(query);}}>
        <label>Search existing events<input type="search" value={query} maxLength={120} onChange={e=>setQuery(e.target.value)} disabled={locked||busy}/></label>
        <button type="submit" className="secondary-button" disabled={locked||busy}>{unconfirmed?"Check recorded link":"Search quality events"}</button>
      </form>
      {options&&!options.canLink&&<p>This source is no longer eligible for a new link.</p>}
      {options?.canLink&&!unconfirmed&&<form className="admin-form" onSubmit={save}><fieldset disabled={locked||busy}>
        <label>Follow-up choice<select required value={mode} onChange={e=>{setMode(e.target.value as typeof mode);setEventId("");setSeverity("");}}>
          <option value="">Choose follow-up</option>
          {options.candidates.length>0&&<option value="REUSE">Link an existing event</option>}
          <option value="CREATE">Create a new linked event</option>
        </select></label>
        <p>{options.candidates.length? "Showing up to 50 matching events; search by number or summary if needed.":"No matching existing events."}</p>
        {mode==="REUSE"&&<label>Quality event<select required value={eventId} onChange={e=>setEventId(e.target.value)}>
          <option value="">Select the existing event</option>{options.candidates.map(event=><option key={event.id} value={event.id}>{event.eventNumber} · {event.summary} · {event.status.replaceAll("_"," ")}</option>)}
        </select></label>}
        {mode==="CREATE"&&<p>The source reference and reason will be used to create one Quality Event. CAPA actions are recorded there.</p>}
        {mode==="CREATE"&&explicitSeverity&&<label>Severity<select required value={severity} onChange={e=>setSeverity(e.target.value)}>
          <option value="">Select severity</option>{["LOW","MEDIUM","HIGH","CRITICAL"].map(value=><option key={value} value={value}>{value}</option>)}
        </select></label>}
        <label>Reason for the link<textarea required maxLength={2000} rows={3} value={reason} onChange={e=>setReason(e.target.value)}/></label>
        <button type="submit" disabled={!mode||!reason.trim()||(mode==="REUSE"&&!eventId)||(mode==="CREATE"&&explicitSeverity&&!severity)}>{mode==="CREATE"?"Create and link event":"Link selected event"}</button>
      </fieldset></form>}
      <button type="button" className="secondary-button" disabled={busy} onClick={()=>{setOpened(false);setOptions(null);setError("");}}>Close follow-up panel</button>
    </>}
  </div>;
}
