"use client";
import { useEffect,useState } from "react";
import Link from "next/link";
import type { OperationalSource } from "@/lib/quality/operational-follow-up";
import type { QualitySourceFollowUp } from "@/lib/quality/source-follow-up";
import { QualitySourceFollowUpControl } from "./quality-source-follow-up";

const labels:Record<OperationalSource,string> = {
  EQUIPMENT_SERVICE:"Failed equipment services",EQUIPMENT_HOLD:"Equipment compliance holds",
  COMPETENCY_ASSESSMENT:"Competency deficiencies",SUPPLIER_QUALIFICATION:"Supplier deficiencies",
};
type View={source:OperationalSource;counts:{source:OperationalSource;total:number;unlinked:number;open:number}[];
  rows:{id:string;title:string;detail:string;occurredAt:string;active:boolean;followUp:QualitySourceFollowUp|null}[];canLink:boolean;page:number};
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
      <p>Counts are source records, not distinct Quality Events or CAPA actions.</p>
      {sourceId&&<button type="button" disabled={loading} onClick={()=>{setSourceId(undefined);setPage(1);refresh();}}>Show all {labels[view.source].toLowerCase()}</button>}
      {!loading&&!error&&view.rows.length===0&&<p>{sourceId?"Source not available.":"No source records in this view."}</p>}
      {!error&&!loading&&view.rows.map(row=><article key={view.source+row.id} className="notice">
        <h4>{row.title}</h4><p>{row.detail}</p><p>Recorded {new Date(row.occurredAt).toLocaleDateString()}</p>
        <QualitySourceFollowUpControl source={view.source} sourceId={row.id} followUp={row.followUp} canLink={view.canLink&&row.active} locked={loading} onChanged={refresh}/>
      </article>)}
      {!sourceId&&count&&<div className="module-action-row">
        <button type="button" disabled={page<=1||loading} onClick={()=>{setPage(p=>p-1);refresh();}}>Previous</button>
        <span>Page {page} · {count.total} source records</span>
        <button type="button" disabled={page*50>=count.total||loading} onClick={()=>{setPage(p=>p+1);refresh();}}>Next</button>
      </div>}
      <p>Use the equipment, competency, or supplier workspace for source-specific evidence and operational decisions.</p>
    </>}
  </section>;
}
