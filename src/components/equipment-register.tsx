"use client";

import {type Ref,useEffect,useRef,useState} from "react";
import {equipmentWorklist,type EquipmentWorklistView} from "@/lib/equipment/worklist";
import {equipmentFilters,equipmentQuery,lastEquipmentPage,loadEquipmentPage,verifyEquipmentCsv,type EquipmentFilters,type EquipmentPage} from "@/lib/equipment/register-scope";
import {downloadCommercialCsvFile} from "@/lib/platform/commercial-csv";
import type {EquipmentEvidenceType} from "@/lib/equipment/workspace-selection";

const views:ReadonlyArray<{value:EquipmentWorklistView;label:string}>=[
 {value:"all",label:"All equipment"},{value:"holds",label:"Active compliance holds"},{value:"clearance-ready",label:"Holds ready for clearance review"},{value:"recalls",label:"Open recalls"},{value:"unavailable",label:"Not usable, excluding retired"},{value:"calibration-attention",label:"Calibration needing attention"},{value:"maintenance-attention",label:"Maintenance needing attention"},{value:"overdue",label:"Overdue calibration or maintenance"},{value:"due-soon",label:"Due within 30 days"},{value:"missing-date",label:"Missing required due date"}];
const scheduleLabels={"not-required":"Not required","missing-date":"Missing due date",overdue:"Overdue","due-soon":"Due within 30 days",scheduled:"",inactive:""};
const actionable=new Set(["overdue","due-soon","missing-date"]);
const empty=equipmentFilters.parse({});
const schedule=(date:string|null,state:keyof typeof scheduleLabels)=>state==="not-required"?scheduleLabels[state]:[date?.replace(/T.*$/,""),scheduleLabels[state]].filter(Boolean).join(" · ")||"—";
export function EquipmentRegister({canManage,enabled,revision,onSelect,onReviewHolds,onRecordEvidence,onReviewRecalls,headingRef,selectionDisabled=false}:{
 canManage:boolean;enabled:boolean;revision:number;headingRef?:Ref<HTMLHeadingElement>;selectionDisabled?:boolean;onSelect:(id:string)=>void;onReviewHolds:(id:string,holdId?:string)=>void;onReviewRecalls:(id:string)=>void;onRecordEvidence?:(id:string,type:EquipmentEvidenceType)=>void;
}){
 const [draft,setDraft]=useState<EquipmentFilters>(empty),[applied,setApplied]=useState<EquipmentFilters>(empty),[page,setPage]=useState(1),[refresh,setRefresh]=useState(0);
 const [result,setResult]=useState<{key:string;data:EquipmentPage}|null>(null),[failure,setFailure]=useState<{key:string;message:string}|null>(null);
 const [exportOpen,setExportOpen]=useState(false),[reason,setReason]=useState(""),[exporting,setExporting]=useState(false),[exportNotice,setExportNotice]=useState("");
 const exportLock=useRef(false),query=equipmentQuery(applied,page),key=JSON.stringify([query,revision,refresh,canManage,enabled]),data=enabled&&result?.key===key?result.data:null,error=failure?.key===key?failure.message:"";
 const edited=equipmentQuery(draft,1)!==equipmentQuery(applied,1),busy=selectionDisabled||exporting;
 useEffect(()=>{
   if(!enabled)return;
   const c=new AbortController();
   void loadEquipmentPage(equipmentFilters.parse(Object.fromEntries(Array.from(new URLSearchParams(query).entries()).filter(([name])=>name!=="page"))),page,canManage,c.signal).then(value=>{
     if(c.signal.aborted)return;
     if(page>lastEquipmentPage(value.total)){setPage(lastEquipmentPage(value.total));return;}
     setResult({key,data:value});
   }).catch(e=>{if(!c.signal.aborted)setFailure({key,message:e instanceof Error?e.message:"Equipment register unavailable."});});
   return()=>c.abort();
 },[key,query,page,enabled,canManage]);
 function apply(f:EquipmentFilters){const parsed=equipmentFilters.parse(f);setDraft(parsed);setApplied(parsed);setPage(1);setRefresh(v=>v+1);setExportOpen(false);setExportNotice("");setReason("");}
 async function exportCsv(event:React.FormEvent){
   event.preventDefault();if(!data?.canManage||edited||!reason.trim()||busy||exportLock.current)return;
   setExporting(true);exportLock.current=true;setExportNotice("");
   try{
     const response=await fetch("/api/equipment/register",{method:"POST",credentials:"same-origin",headers:{"content-type":"application/json"},body:JSON.stringify({...applied,reason:reason.trim()})});
     if(!response.ok){const body=await response.json().catch(()=>null);setExportNotice(body?.error??"Equipment export unavailable.");return;}
     downloadCommercialCsvFile("trace-qms-equipment-register.csv",await verifyEquipmentCsv(response,applied));
     setExportNotice("Verified equipment register downloaded; export recorded in audit history.");setExportOpen(false);setReason("");
   }catch{setExportNotice("Download could not be verified. Review browser downloads and audit history before retrying.");}
   finally{exportLock.current=false;setExporting(false);}
 }
 if(!enabled)return null;
 return <div className="module-section-stack">
   <h3 ref={headingRef} tabIndex={-1}>Equipment register</h3>
   {data?.shortcuts&&<div className="module-action-row">{([{value:"calibration-attention",label:"Calibration needing attention",count:data.shortcuts.calibration},{value:"maintenance-attention",label:"Maintenance needing attention",count:data.shortcuts.maintenance},{value:"holds",label:"Active compliance holds",count:data.shortcuts.holds}] as const).map(s=><button key={s.value} type="button" disabled={busy} onClick={()=>apply({...empty,view:s.value})}>{s.label} ({s.count})</button>)}</div>}
   <form className="admin-form" onSubmit={e=>{e.preventDefault();apply(draft);}}>
     <label>Search equipment<input type="search" maxLength={200} placeholder="Equipment number or name" value={draft.query} disabled={busy} onChange={e=>setDraft({...draft,query:e.target.value})}/></label>
     <label>View<select value={draft.view} disabled={busy} onChange={e=>setDraft({...draft,view:e.target.value as EquipmentFilters["view"]})}>{views.map(v=><option key={v.value} value={v.value}>{v.label}</option>)}</select></label>
     <label>Status<select value={draft.status} disabled={busy} onChange={e=>setDraft({...draft,status:e.target.value as EquipmentFilters["status"]})}><option value="">All statuses</option><option value="PLANNED">Planned</option><option value="ACTIVE">Active</option><option value="OUT_OF_SERVICE">Out of service</option><option value="RETIRED">Retired</option></select></label>
     <button disabled={busy}>Apply filters</button><button type="button" disabled={busy} onClick={()=>apply(empty)}>Clear filters</button>
   </form>
   {error?<div><p role="alert">{error}</p><button disabled={busy} onClick={()=>setRefresh(v=>v+1)}>Retry register</button></div>:!data?<p role="status">Loading equipment register…</p>:<>
     <p role="status">{data.total} matching equipment records · Page {page} of {lastEquipmentPage(data.total)} · Observed {data.today} UTC{edited?" · Apply changed filters before exporting.":""}</p>
     {data.canManage&&<button type="button" disabled={busy||edited} onClick={()=>{setExportOpen(v=>!v);setExportNotice("");}}>{exportOpen?"Cancel export":"Export matching equipment CSV"}</button>}
     {exportOpen&&data.canManage&&!edited&&<form className="admin-form" onSubmit={exportCsv}><p>Export all matching metadata with an audit reason; private evidence is not included.</p><label>Audit reason<textarea required maxLength={500} disabled={busy} value={reason} onChange={e=>setReason(e.target.value)}/></label><button disabled={busy||!reason.trim()}>{exporting?"Verifying download…":"Download equipment CSV"}</button></form>}
     {exportNotice&&<p role="status">{exportNotice}</p>}
     <div className="table-wrap"><table><thead><tr><th>Equipment</th><th>Status</th><th>Usability</th><th>Calibration due</th><th>Maintenance due</th><th>Holds</th><th>Recalls</th><th>Actions</th></tr></thead><tbody>
       {equipmentWorklist(data.rows,data.today).map(({item,calibration,maintenance})=>{const ready=applied.view==="clearance-ready"?item.firstReadyHoldId??undefined:undefined;return <tr key={item.id}>
         <td><button type="button" className="link-button" disabled={busy} onClick={()=>onSelect(item.id)}>{item.equipmentNumber} — {item.name}</button></td><td>{item.status.replaceAll("_"," ")}</td><td><strong>{item.usable?"Usable":"Not usable"}</strong></td><td>{schedule(item.nextCalibrationDueAt,calibration)}</td><td>{schedule(item.nextMaintenanceDueAt,maintenance)}</td><td>{item.activeHoldCount}{item.readyHoldCount>0&&" · "+item.readyHoldCount+" ready"}</td><td><button type="button" className="link-button" disabled={busy} onClick={()=>onReviewRecalls(item.id)}>{item.openRecallCount} open</button></td>
         <td>{item.activeHoldCount>0&&<button type="button" className="secondary-button" disabled={busy} onClick={()=>onReviewHolds(item.id,ready)}>{ready?"Review ready hold":"Review holds"}</button>}
         {data.canManage&&onRecordEvidence&&actionable.has(calibration)&&<button type="button" className="secondary-button" disabled={busy} onClick={()=>onRecordEvidence(item.id,"CALIBRATED")}>Record calibration</button>}
         {data.canManage&&onRecordEvidence&&actionable.has(maintenance)&&<button type="button" className="secondary-button" disabled={busy} onClick={()=>onRecordEvidence(item.id,"MAINTENANCE")}>Record maintenance</button>}</td>
       </tr>})}
       {!data.rows.length&&<tr><td colSpan={8}>No equipment matches the applied filters.</td></tr>}
     </tbody></table></div>
     <div className="module-action-row"><button disabled={busy||page<=1} onClick={()=>setPage(v=>v-1)}>Previous page</button><button disabled={busy||!data.hasMore||page>=lastEquipmentPage(data.total)} onClick={()=>setPage(v=>v+1)}>Next page</button><button disabled={busy} onClick={()=>setRefresh(v=>v+1)}>Refresh register</button></div>
     {data.analytics&&<details className="workspace-disclosure"><summary>Equipment metrics</summary><div className="stat-grid">
       {[[data.analytics.total,"Total equipment"],[data.analytics.active,"Active"],[data.analytics.activeHolds,"Active compliance holds"],[data.analytics.calibrationDue30,"Calibration due within 30 days"],[data.analytics.maintenanceDue30,"Maintenance due within 30 days"],[data.analytics.serviceFailures90,"Service failures in the last 90 days"]].map(([n,label])=><article key={label}><strong>{n}</strong><span>{label}</span></article>)}
     </div></details>}
   </>}
 </div>;
}
