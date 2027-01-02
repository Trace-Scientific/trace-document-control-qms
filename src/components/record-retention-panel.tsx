"use client";

import { useEffect, useState, type FormEvent } from "react";
import {verifyRecordRetention,type RecordRetentionClassification,type RetentionDetail} from "@/lib/records/register-scope";

export const retentionLabels:Record<RecordRetentionClassification,string>={
  HELD:"Active legal hold",RETAINED:"Retention period in effect",ELIGIBLE:"Recorded policy period elapsed",NO_POLICY:"No matching active policy",
};
export function retentionBlock(state:RecordRetentionClassification){
  return state==="HELD"||state==="RETAINED";
}
const date=(value:string)=>new Date(value).toLocaleString(undefined,{timeZone:"UTC"})+" UTC";
export type RecordRetentionChange=(operation:{operation:"CREATE_HOLD";reason:string}|{operation:"RELEASE_HOLD";holdId:string;reason:string})=>Promise<boolean>;
export function RecordRetentionPanel({recordId,disabled,onChange}:{recordId:string;disabled:boolean;onChange:RecordRetentionChange}){
  const [revision,setRevision]=useState(0),[result,setResult]=useState<{revision:number;data:RetentionDetail}|null>(null);
  const [error,setError]=useState<{revision:number;message:string}|null>(null),[reason,setReason]=useState(""),[release,setRelease]=useState("");
  const data=result?.revision===revision?result.data:null;
  const message=error?.revision===revision?error.message:"";
  useEffect(()=>{
    const controller=new AbortController();
    void fetch("/api/records/"+encodeURIComponent(recordId)+"/retention",{credentials:"same-origin",cache:"no-store",signal:controller.signal}).then(async response=>{
      if(!response.ok)throw Error(response.status===403?"Retention administration access denied.":"Unable to load record retention.");
      const body=await response.json();
      if(!controller.signal.aborted)setResult({revision,data:verifyRecordRetention(body.data,recordId)});
    }).catch(problem=>{if(!controller.signal.aborted)setError({revision,message:problem.message});});
    return()=>controller.abort();
  },[recordId,revision]);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!data||disabled||!reason.trim()||(release&&!data.activeHolds.some(h=>h.id===release)))return;
    if(await onChange(release?{operation:"RELEASE_HOLD",holdId:release,reason:reason.trim()}:{operation:"CREATE_HOLD",reason:reason.trim()})){
      setReason("");setRelease("");setRevision(v=>v+1);
    }
  }
  return <section className="workspace-disclosure-content" aria-label="Record retention administration">
    <h4>Retention &amp; legal holds</h4>
    <button type="button" disabled={disabled||(!data&&!message)} onClick={()=>{setRelease("");setReason("");setRevision(v=>v+1);}}>Refresh retention</button>
    {message?<p role="alert">{message}</p>:data?<>
      <p role="status">{retentionLabels[data.state==="ELIGIBLE"&&!data.policies.length?"NO_POLICY":data.state]} · Observed {date(data.observedAt)}</p>
      <p>{data.retentionEligibleAt?"Longest active policy date: "+date(data.retentionEligibleAt):"No matching active retention period."} This is not authorization to remove or dispose of evidence.</p>
      {data.policies.length>0&&<ul>{data.policies.map(p=><li key={p.id}>{p.recordType} · {p.retentionDays} days · {p.jurisdiction??"All jurisdictions"}</li>)}</ul>}
      {data.activeHolds.length>0?<ul>{data.activeHolds.map(h=><li key={h.id}><strong>Placed {date(h.createdAt)}</strong><p>{h.reason}</p>
        <button type="button" disabled={disabled} aria-pressed={release===h.id} onClick={()=>{setRelease(h.id);setReason("");}}>Select this hold for release</button></li>)}</ul>:<p>No active holds on this record.</p>}
      {(!data.activeHolds.length||release)&&<form className="admin-form" onSubmit={event=>void submit(event)}>
        <label>{release?"Release reason":"Preservation reason"}<textarea value={reason} onChange={event=>setReason(event.target.value)} required maxLength={500} disabled={disabled}/></label>
        <button type="submit" disabled={disabled||!reason.trim()}>{release?"Release selected hold":"Place legal hold on this record"}</button>
        {release&&<button type="button" disabled={disabled} onClick={()=>{setRelease("");setReason("");}}>Cancel release</button>}
      </form>}
    </>:<p role="status">Loading record retention…</p>}
  </section>;
}
