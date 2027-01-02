"use client";
import { useEffect,useRef,useState,type FormEvent } from "react";
import type { SupplierAssessment,SupplierQualityRow } from "@/lib/inventory/supplier-quality";
import { supplierQualityQueues,supplierQualityQueueLabels,SUPPLIER_QUALITY_PAGE_SIZE,type SupplierQualityQueue,type SupplierQualityCounts } from "@/lib/inventory/supplier-quality-register";
import type { SupplierAssignmentDetail } from "@/lib/inventory/supplier-qualification-assignment";
import { SupplierAssignmentPanel } from "./supplier-assignment-panel";
import { QualitySourceFollowUpControl } from "./quality-source-follow-up";

type View={suppliers:SupplierQualityRow[];hasNext:boolean;counts:SupplierQualityCounts;queue:SupplierQualityQueue;observedOn:string;total:number;selected:Pick<SupplierQualityRow,"id"|"supplierNumber"|"name"|"status">|null;history:SupplierAssessment[];assignment:SupplierAssignmentDetail|null;canManage:boolean;canLink:boolean};
export function SupplierQualityWorkspace({initialSupplierId}:{initialSupplierId?:string}){
  const [search,setSearch]=useState(""),[query,setQuery]=useState(""),[page,setPage]=useState(1),[selected,setSelected]=useState(initialSupplierId??""),[queue,setQueue]=useState<SupplierQualityQueue>("ALL");
  const [view,setView]=useState<View>(),[revision,setRevision]=useState(0),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[notice,setNotice]=useState(""),[error,setError]=useState("");
  const detailHeading=useRef<HTMLHeadingElement>(null),lastFocused=useRef("");
  useEffect(()=>{
    if(!selected){lastFocused.current="";return;}
    if(view?.selected?.id===selected&&!loading&&!error&&lastFocused.current!==selected){
      lastFocused.current=selected;detailHeading.current?.focus();
    }
  },[selected,view,loading,error]);
  const refresh=()=>{setLoading(true);setError("");setRevision(v=>v+1);};
  useEffect(()=>{
    const controller=new AbortController();
    const params=new URLSearchParams({query,queue,page:String(page),...(selected?{supplierId:selected}:{})});
    void fetch("/api/inventory/supplier-quality?"+params,{signal:controller.signal,cache:"no-store"}).then(async response=>{
      const body=await response.json();if(!response.ok)throw new Error(body.error??"Unable to load suppliers.");
      if(!controller.signal.aborted){setView(body.data);setLoading(false);}
    }).catch(e=>{if(!controller.signal.aborted){setError(e instanceof Error?e.message:"Unable to load suppliers.");setLoading(false);}});
    return ()=>controller.abort();
  },[query,queue,page,selected,revision]);
  async function submit(event:FormEvent<HTMLFormElement>,operation:"REGISTER"|"ASSESS"|"ASSIGN"){
    event.preventDefault();if(loading||saving||error||!view?.canManage)return;
    const form=event.currentTarget,data=new FormData(form);
    const payload=operation==="REGISTER"?{operation,supplierNumber:data.get("supplierNumber"),name:data.get("name")}:
      operation==="ASSIGN"?{operation,supplierId:view.selected?.id,expectedVersion:view.assignment?.history[0]?.version??0,ownerUserId:data.get("ownerUserId"),reason:data.get("reason")}:
      {operation,supplierId:view.selected?.id,expectedRevision:view.history[0]?.revision??0,disposition:data.get("disposition"),evidence:data.get("evidence"),reviewDueOn:data.get("reviewDueOn")};
    setSaving(true);setNotice("");
    try{
      const response=await fetch("/api/inventory/supplier-quality",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});
      const body=await response.json();if(!response.ok||!body.data?.id)throw new Error(body.error??"Record outcome unconfirmed.");
      if(operation==="REGISTER"){setSelected(body.data.id);setQuery("");setSearch("");setQueue("ALL");setPage(1);}
      form.reset();setNotice(operation==="REGISTER"?"Supplier registered.":operation==="ASSIGN"?"Accountable owner revision recorded.":"Qualification revision recorded.");refresh();
    }catch(e){setNotice((e instanceof Error?e.message:"Outcome unconfirmed.")+" Refresh records before retrying.");refresh();}
    finally{setSaving(false);}
  }
  const disabled=loading||saving||!!error;
  const selectQueue=(value:SupplierQualityQueue)=>{setQueue(value);setPage(1);refresh();};
  return <section className="module-section-stack">
    <div className="section-heading"><div><h3>Supplier qualification</h3><p>Record qualification evidence, review dates and shared quality follow-up. Qualification does not change purchasing eligibility.</p></div>
      <button type="button" className="secondary-button" onClick={refresh} disabled={loading||saving}>Refresh</button></div>
    {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}{loading&&<p role="status">Loading supplier quality records…</p>}
    <form className="admin-form" onSubmit={e=>{e.preventDefault();setQuery(search);setPage(1);refresh();}}>
      <label>Search supplier<input value={search} onChange={e=>setSearch(e.target.value)} maxLength={120}/></label>
      <label>Review queue<select value={queue} disabled={loading||saving} onChange={e=>selectQueue(e.target.value as SupplierQualityQueue)}>
        {supplierQualityQueues.map(key=><option key={key} value={key}>{supplierQualityQueueLabels[key]}</option>)}
      </select></label>
      <div className="module-action-row"><button disabled={loading||saving}>Search</button>
      <button type="button" className="secondary-button" disabled={loading||saving} onClick={()=>{setSearch("");setQuery("");selectQueue("ALL");}}>Clear filters</button></div></form>
    {view&&<>
      {!loading&&!error&&<div className="module-section-stack">
        <div className="module-action-row" aria-label="Supplier review queues">
          {(["ATTENTION","OVERDUE","DUE_SOON","UNASSESSED","OWNER_GAP"] as const).map(key=>
            <button key={key} type="button" className={view.queue===key?"primary-button":"secondary-button"} aria-pressed={view.queue===key}
              disabled={saving} onClick={()=>selectQueue(key)}>{supplierQualityQueueLabels[key]} · {view.counts[key]}</button>)}
        </div>
        <p role="status"><strong>{supplierQualityQueueLabels[view.queue]}: {view.total}</strong> · Review date basis {view.observedOn} UTC.
          {query&&<> Search: “{query}”.</>} Queue counts overlap and refer to the applied search; inactive suppliers are excluded from attention queues.</p>
      </div>}
      {!loading&&!error&&<><div className="table-wrap"><table><thead><tr><th>Supplier</th><th>Lifecycle</th><th>Qualification</th><th>Review due</th><th>Accountable owner</th><th>Action</th></tr></thead><tbody>
        {view.suppliers.map(s=><tr key={s.id}><td>{s.supplierNumber} · {s.name}</td><td>{s.status==="ACTIVE"?"Active":"Inactive"}</td><td>{s.latest?.disposition.replaceAll("_"," ")??"Not assessed"}</td>
          <td>{s.latest?.reviewDueOn??"—"} {s.latest&&s.status==="ACTIVE"&&s.latest.reviewDueOn<view.observedOn&&"· overdue"}</td><td>{s.assignment? s.assignment.ownerName+(s.assignment.ownerActive?"":" · unavailable") : "Unassigned"}</td><td><button type="button" disabled={disabled} onClick={()=>{setSelected(s.id);refresh();}}>Review</button></td></tr>)}
        {!view.suppliers.length&&!loading&&!error&&<tr><td colSpan={6}>{view.total?"No suppliers on this page. Return to the first page.":"No suppliers match the selected queue and search."}</td></tr>}
      </tbody></table></div>
      <div className="module-action-row"><button disabled={page===1||disabled} onClick={()=>{setPage(p=>p-1);refresh();}}>Previous</button><span>Page {page}{!loading&&!error&&<> · {view.suppliers.length?(page-1)*SUPPLIER_QUALITY_PAGE_SIZE+1:0}–{view.suppliers.length?(page-1)*SUPPLIER_QUALITY_PAGE_SIZE+view.suppliers.length:0} of {view.total}</>}</span>
        {page>1&&<button type="button" disabled={disabled} onClick={()=>{setPage(1);refresh();}}>First page</button>}
        <button disabled={!view.hasNext||page>=10000||disabled} onClick={()=>{setPage(p=>p+1);refresh();}}>Next</button></div></>}
      {view.canManage&&<details className="workspace-disclosure"><summary>Register supplier</summary><form className="admin-form" onSubmit={e=>void submit(e,"REGISTER")}>
        <fieldset disabled={disabled}><label>Supplier number<input name="supplierNumber" required maxLength={80}/></label><label>Name<input name="name" required maxLength={240}/></label>
          <button type="submit">Register supplier</button></fieldset></form></details>}
      {selected&&!loading&&!error&&(!view?.selected||view.selected.id!==selected)&&<p role="status">The selected supplier is unavailable. Select another supplier explicitly.</p>}
      {view.selected?.id===selected&&!loading&&!error&&<section className="module-section-stack" key={view.selected.id}>
        <h4 ref={detailHeading} tabIndex={-1}>{view.selected.supplierNumber} · {view.selected.name}</h4><button type="button" className="secondary-button" disabled={disabled} onClick={()=>{setSelected("");refresh();}}>Close selected supplier</button>
        <SupplierAssignmentPanel assignment={view.assignment} active={view.selected.status==="ACTIVE"} canManage={view.canManage}
          disabled={disabled} onSubmit={e=>void submit(e,"ASSIGN")}/>
        {view.canManage&&view.selected.status==="ACTIVE"&&<form className="admin-form" onSubmit={e=>void submit(e,"ASSESS")}>
          <fieldset disabled={disabled}><legend>Record new qualification revision</legend>
            <label>Disposition<select name="disposition" required defaultValue=""><option value="">Select disposition</option><option value="QUALIFIED">Qualified</option><option value="CONDITIONAL">Conditional</option><option value="NOT_QUALIFIED">Not qualified</option></select></label>
            <label>Evidence and rationale<textarea name="evidence" required maxLength={2000}/></label>
            <label>Next review date<input name="reviewDueOn" type="date" required/></label>
            <button type="submit">Record qualification</button></fieldset>
        </form>}
        <h4>Most recent 50 qualification revisions</h4>{!view.history.length&&<p>No qualification recorded.</p>}
        {view.history.map(r=><article className="notice" key={r.id}><strong>Revision {r.revision} · {r.disposition.replaceAll("_"," ")}</strong><p>{r.evidence}</p>
          <p>Review due {r.reviewDueOn} · recorded {new Date(r.createdAt).toLocaleDateString()}</p>
          {(r.disposition!=="QUALIFIED"||r.followUp)&&<QualitySourceFollowUpControl source="SUPPLIER_QUALIFICATION" sourceId={r.id} followUp={r.followUp}
            canLink={view.canLink&&view.selected?.status==="ACTIVE"&&r.id===view.history[0]?.id&&r.disposition!=="QUALIFIED"} locked={disabled} onChanged={refresh}/>}</article>)}
      </section>}
    </>}
  </section>;
}
