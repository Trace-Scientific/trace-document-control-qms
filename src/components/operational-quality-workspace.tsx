"use client";
import { useEffect,useRef,useState,type FormEvent } from "react";
import Link from "next/link";
import type { OperationalSource,RecallReview } from "@/lib/quality/operational-follow-up";
import type { QualitySourceFollowUp } from "@/lib/quality/source-follow-up";
import { QualitySourceFollowUpControl } from "./quality-source-follow-up";

const labels:Record<OperationalSource,string> = {
  EQUIPMENT_SERVICE:"Failed equipment services",EQUIPMENT_HOLD:"Equipment compliance holds",
  COMPETENCY_ASSESSMENT:"Competency deficiencies",SUPPLIER_QUALIFICATION:"Supplier deficiencies",
  MATERIAL_LOT_DISPOSITION:"Adverse lot dispositions",MATERIAL_RECALL_IMPACT:"Recall impact reviews",
};
type View={source:OperationalSource;counts:{source:OperationalSource;total:number;unlinked:number;open:number}[];
  canonical:{linkedEvents:number;pendingEvents:number};
  rows:{id:string;title:string;detail:string;occurredAt:string;active:boolean;followUp:QualitySourceFollowUp|null;recallReview?:RecallReview|null}[];
  canManageRecall:boolean;canLink:boolean;page:number};
const dispositions={NO_IMPACT:"No impact",POTENTIAL_IMPACT:"Potential impact",CONFIRMED_IMPACT:"Confirmed impact"} as const;
function RecallImpactReview({row,canManage,onChanged}:{row:View["rows"][number];canManage:boolean;onChanged:()=>void}){
  const review=row.recallReview!;
  const [action,setAction]=useState<"disposition"|"close">("disposition");
  const [disposition,setDisposition]=useState<keyof typeof dispositions|"">("");
  const [reason,setReason]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[uncertain,setUncertain]=useState(false);
  const lock=useRef(false);
  const canClose=!!review.disposition&&(!row.followUp||row.followUp.signedClosed);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(lock.current||uncertain||!canManage||review.closed||!reason.trim()||(action==="disposition"?!disposition:!canClose))return;
    lock.current=true;setBusy(true);setError("");
    try{
      const response=await fetch("/api/inventory/recall-controls",{method:"POST",credentials:"same-origin",headers:{"content-type":"application/json"},
        body:JSON.stringify({action,impactId:row.id,reason,...(action==="disposition"?{disposition}:{})})});
      const body=await response.json().catch(()=>null);
      if(response.status>=500||response.status===408||response.ok&&!body?.data?.id)throw new Error("Unconfirmed");
      if(!response.ok){setError(body?.error??"Unable to record impact review.");return;}
      onChanged();
    }catch{setUncertain(true);setError("The review outcome is unconfirmed. Refresh the impact before submitting another action.");}
    finally{lock.current=false;setBusy(false);}
  }
  return <section className="module-section-stack">
    <h5>Recorded impact review</h5>
    <p>{review.closed?"Closed":"Open"} · {review.disposition?review.disposition.replaceAll("_"," ").toLowerCase():"Disposition not recorded"}</p>
    {review.reason&&<p>{review.reason}</p>}
    {!review.closed&&row.followUp&&!row.followUp.signedClosed&&<p>Signed quality closure is required before closing this impact.</p>}
    {canManage&&!review.closed&&<form className="admin-form" onSubmit={submit}>
      <fieldset disabled={busy||uncertain}>
        <label>Review action<select value={action} onChange={event=>setAction(event.target.value as typeof action)}><option value="disposition">Record disposition</option>
          <option value="close" disabled={!canClose}>Close impact</option></select></label>
        {action==="disposition"&&<label>Disposition<select required value={disposition} onChange={event=>setDisposition(event.target.value as typeof disposition)}>
          <option value="">Select disposition</option>{Object.entries(dispositions).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>}
        <label>Reason<textarea required maxLength={5000} value={reason} onChange={event=>setReason(event.target.value)}/></label>
        <button type="submit" className="secondary-button" disabled={action==="close"&&!canClose||!reason.trim()||action==="disposition"&&!disposition}>{action==="close"?"Record impact closure":"Record impact disposition"}</button>
      </fieldset>
      {error&&<p role="alert">{error}</p>}{uncertain&&<button type="button" onClick={onChanged}>Refresh recorded impact</button>}
    </form>}
  </section>;
}
export function OperationalQualityWorkspace({initialSource,initialSourceId}:{initialSource?:OperationalSource;initialSourceId?:string}){
  const [source,setSource]=useState(initialSource),[sourceId,setSourceId]=useState(initialSourceId),[page,setPage]=useState(1);
  const [view,setView]=useState<View>(),[loading,setLoading]=useState(true),[error,setError]=useState(""),[revision,setRevision]=useState(0);
  const refresh=()=>{setLoading(true);setError("");setRevision(v=>v+1);};
  useEffect(()=>{
    const controller=new AbortController();
    const params=new URLSearchParams({page:String(page),...(source?{source}:{}),...(sourceId?{sourceId}:{})});
    void fetch("/api/quality/operational-follow-up?"+params,{signal:controller.signal,cache:"no-store"}).then(async response=>{
      const body=await response.json();if(!response.ok)throw new Error(body.error??"Unable to load quality follow-up.");
      if(!controller.signal.aborted){setView(body.data);setLoading(false);}
    }).catch(e=>{if(!controller.signal.aborted){setError(e instanceof Error?e.message:"Unable to load follow-up.");setLoading(false);}});
    return ()=>controller.abort();
  },[source,sourceId,page,revision]);
  const count=view?.counts.find(row=>row.source===view.source);
  return <section className="module-section-stack">
    <div className="section-heading"><div><h3>Operational quality follow-up</h3>
      <p>Review source deficiencies and link the same Quality Event when corrective work is shared.</p></div>
      <button type="button" className="secondary-button" disabled={loading} onClick={refresh}>Refresh</button></div>
    <p><Link href="/?capaWork=mine#operational-workspaces">My CAPA actions</Link> · <Link href="/?qualityWork=events#operational-workspaces">Quality Events</Link></p>
    {error&&<p role="alert">{error}</p>}{loading&&<p role="status">Loading source records…</p>}
    {view&&<>
      <div className="module-action-row">{view.counts.map(row=><button type="button" className="secondary-button" key={row.source}
        aria-pressed={view.source===row.source} disabled={loading} onClick={()=>{setSource(row.source);setSourceId(undefined);setPage(1);refresh();}}>
        {labels[row.source]} · {row.unlinked} unlinked · {row.open} linked, closure pending</button>)}</div>
      <p>Across accessible source categories: <strong>{view.canonical.linkedEvents}</strong> distinct linked Quality Events · <strong>{view.canonical.pendingEvents}</strong> awaiting signed closure.</p>
      <p>Category counts are source records, not distinct Quality Events or CAPA actions. Unlinked records require review, not necessarily a CAPA.</p>
      {sourceId&&<button type="button" disabled={loading} onClick={()=>{setSourceId(undefined);setPage(1);refresh();}}>Show all {labels[view.source].toLowerCase()}</button>}
      {!loading&&!error&&view.rows.length===0&&<p>{sourceId?"Source not available.":"No source records in this view."}</p>}
      {!error&&!loading&&view.rows.map(row=><article key={view.source+row.id} className="notice">
        <h4>{row.title}</h4><p>{row.detail}</p><p>Recorded {new Date(row.occurredAt).toLocaleDateString()}</p>
        <QualitySourceFollowUpControl source={view.source} sourceId={row.id} followUp={row.followUp} canLink={view.canLink&&row.active} locked={loading} onChanged={refresh}/>
        {view.source==="MATERIAL_RECALL_IMPACT"&&row.recallReview&&<RecallImpactReview row={row} canManage={view.canManageRecall} onChanged={refresh}/>}
      </article>)}
      {!sourceId&&count&&<div className="module-action-row">
        <button type="button" disabled={page<=1||loading} onClick={()=>{setPage(p=>p-1);refresh();}}>Previous</button>
        <span>Page {page} · {count.total} source records</span>
        <button type="button" disabled={page*50>=count.total||loading} onClick={()=>{setPage(p=>p+1);refresh();}}>Next</button>
      </div>}
      <p>Use the equipment, competency, supplier, or inventory workspace for source-specific evidence and operational decisions.</p>
    </>}
  </section>;
}
