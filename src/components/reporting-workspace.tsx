"use client";
import {useEffect,useRef,useState} from "react";
import {DocumentObligationSummary} from "./document-obligation-summary";
import {GovernedReportHistory} from "./governed-report-history";

import {reportSourceCatalog,statusLabel,type ReportSourceKey as SourceKey} from "@/lib/reporting/report-source-catalog";
type Definition={id:string;code:string;name:string;sourceKey:SourceKey;active:boolean};
type SavedView={id:string;reportDefinitionId:string;name:string;parameters:{status?:string}};
const endpoint="/api/reporting";
async function readJson<T>(response:Response):Promise<T>{
  const body=await response.json().catch(()=>null);if(!response.ok||!body?.data)throw Error(body?.error??"Reporting operation unavailable.");return body.data as T;
}
export function ReportingWorkspace({canManage,canExport}:{canManage:boolean;canExport:boolean}){
  const [sources,setSources]=useState<SourceKey[]>([]),[definitions,setDefinitions]=useState<Definition[]>([]),[selected,setSelected]=useState(""),[status,setStatus]=useState("");
  const [saved,setSaved]=useState<{definitionId:string;views:SavedView[]}|null>(null),[savedViewId,setSavedViewId]=useState(""),[savedViewName,setSavedViewName]=useState("");
  const [definitionState,setDefinitionState]=useState<"loading"|"ready"|"error">("loading"),[viewError,setViewError]=useState<{id:string;message:string}|null>(null);
  const [revision,setRevision]=useState(0),[viewRevision,setViewRevision]=useState(0),[historyRevision,setHistoryRevision]=useState(0),[executionId,setExecutionId]=useState("");
  const [message,setMessage]=useState(""),[commandBusy,setBusy]=useState(false),[detailBusy,setDetailBusy]=useState(false),lock=useRef(false);
  const busy=commandBusy||detailBusy;
  const [newCode,setNewCode]=useState(""),[newName,setNewName]=useState(""),[newDescription,setNewDescription]=useState(""),[newSource,setNewSource]=useState<SourceKey|"">("");
  const definition=definitions.find(d=>d.id===selected&&d.active!==false),allowedStatuses=definition?reportSourceCatalog[definition.sourceKey].statuses:[];
  const savedViews=saved?.definitionId===selected?saved.views:[],viewsReady=saved?.definitionId===selected;
  useEffect(()=>{
    const controller=new AbortController();
    const options={cache:"no-store" as const,signal:controller.signal};
    void Promise.all([fetch(endpoint,options).then(readJson<Definition[]>),fetch(endpoint+"?catalog=1",options).then(readJson<SourceKey[]>)]).then(([data,allowed])=>{
      if(controller.signal.aborted)return;
      setSources(allowed);setNewSource(current=>current&&allowed.includes(current)?current:allowed[0]??"");
      setDefinitions(data);setDefinitionState("ready");setSelected(current=>data.some(d=>d.id===current&&d.active!==false)?current:data.find(d=>d.active!==false)?.id??"");
    }).catch(()=>{if(!controller.signal.aborted)setDefinitionState("error");});
    return()=>controller.abort();
  },[revision]);
  useEffect(()=>{
    if(!selected)return;
    const controller=new AbortController();
    void fetch(endpoint+"?savedViewsFor="+encodeURIComponent(selected),{cache:"no-store",signal:controller.signal}).then(readJson<SavedView[]>).then(data=>{
      if(controller.signal.aborted)return;setSaved({definitionId:selected,views:data});setViewError(null);
    }).catch(error=>{if(!controller.signal.aborted){setViewError({id:selected,message:error instanceof Error?error.message:"Unable to load saved views."});setSaved(null);}});
    return()=>controller.abort();
  },[selected,viewRevision]);
  function chooseReport(id:string){setSelected(id);setStatus("");setSavedViewId("");setSavedViewName("");setMessage("");}
  function chooseSavedView(id:string){setSavedViewId(id);setStatus(savedViews.find(v=>v.id===id)?.parameters.status??"");}
  async function command<T>(payload:object,success:string,onSuccess:(value:T)=>void){
    if(lock.current||detailBusy)return;lock.current=true;setBusy(true);setMessage("");
    try{
      const result=await readJson<T>(await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)}));
      onSuccess(result);setMessage(success);
    }catch(error){setMessage(error instanceof Error?error.message:"Unable to confirm reporting operation. Refresh before retrying.");}
    finally{lock.current=false;setBusy(false);}
  }
  function execute(){
    if(!definition||definitionState!=="ready")return;
    void command<{executionId:string}>(savedViewId?{operation:"execute",reportDefinitionId:selected,savedViewId}:{operation:"execute",reportDefinitionId:selected,parameters:status?{status}:{}},
      "Report executed. Review the exact stored results below.",result=>{setExecutionId(result.executionId);setHistoryRevision(n=>n+1);});
  }
  function saveView(){if(!definition||!savedViewName.trim())return;void command({operation:"save-view",reportDefinitionId:selected,name:savedViewName.trim(),parameters:status?{status}:{}},"Personal saved view recorded.",()=>{setSavedViewName("");setViewRevision(n=>n+1);});}
  function deleteView(){if(!savedViewId)return;void command({operation:"delete-view",savedViewId},"Selected personal view deleted.",()=>{setSavedViewId("");setStatus("");setViewRevision(n=>n+1);});}
  function createDefinition(){if(!canManage||!newSource||!sources.includes(newSource)||!newCode.trim()||!newName.trim())return;
    void command<{id:string}>({operation:"create-definition",code:newCode.trim(),name:newName.trim(),description:newDescription.trim()||null,sourceKey:newSource},"Governed report definition created.",result=>{
      chooseReport(result.id);
      setNewCode("");setNewName("");setNewDescription("");setDefinitionState("loading");setRevision(n=>n+1);
    });}
  function standardDefinition(){
    if(!canManage||!newSource||!sources.includes(newSource))return;
    void command<{id:string;created:boolean}>({operation:"ensure-standard-definition",sourceKey:newSource},
      "Standard report selected. Choose a filter and run it below.",result=>{chooseReport(result.id);setDefinitionState("loading");setRevision(n=>n+1);});
  }
  return <section className="workspace-section reporting-workspace" aria-labelledby="reporting-workspace-title">
    <div className="workspace-heading"><div><h2 id="reporting-workspace-title">Reporting & Analytics</h2></div></div>
    <DocumentObligationSummary canExport={canExport}/>
    <div className="stat-grid reporting-stat-grid">
      <article><strong>{definitionState==="ready"?definitions.length:"—"}</strong><span>Governed report definitions</span></article>
      <article><strong>{definitionState==="ready"?sources.length:"—"}</strong><span>Available approved report sources</span></article>
      <article><strong>{viewsReady?savedViews.length:"—"}</strong><span>Personal views for selected report</span></article>
    </div>
    {definitionState==="error"&&<p role="alert">Report catalog or definitions unavailable. <button type="button" onClick={()=>{setDefinitionState("loading");setRevision(n=>n+1);}}>Retry definitions</button></p>}
    {definitionState==="loading"&&<p role="status">Loading report definitions…</p>}
    {definitionState==="ready"&&!sources.length&&<p role="status">No report sources are available with your current module permissions. Contact your administrator if access is needed.</p>}
    {canManage&&sources.length>0&&<section className="card reporting-admin-form" aria-labelledby="standard-report-title">
      <h3 id="standard-report-title">Set up a standard report</h3>
      <div className="admin-form"><label>Approved source<select value={newSource} disabled={busy||definitionState!=="ready"} onChange={e=>setNewSource(e.target.value as SourceKey)}>
        {sources.map(key=><option key={key} value={key}>{reportSourceCatalog[key].label}</option>)}</select></label>
        <button type="button" disabled={busy||definitionState!=="ready"||!newSource} onClick={standardDefinition}>Select standard report</button></div>
      <p>Reuse the standard definition if it already exists. No source records are changed.</p>
    </section>}
    {canManage&&sources.length>0&&<details className="workspace-disclosure"><summary>Create custom report definition</summary>
      <form className="card admin-form reporting-admin-form" onSubmit={e=>{e.preventDefault();createDefinition();}}>
        <label>Code<input required maxLength={80} value={newCode} disabled={busy} onChange={e=>setNewCode(e.target.value)}/></label>
        <label>Name<input required maxLength={240} value={newName} disabled={busy} onChange={e=>setNewName(e.target.value)}/></label>
        <label className="equipment-form-wide">Description<input maxLength={2000} value={newDescription} disabled={busy} onChange={e=>setNewDescription(e.target.value)}/></label>
        <label>Approved source<select value={newSource} disabled={busy} onChange={e=>setNewSource(e.target.value as SourceKey)}>{sources.map(key=><option key={key} value={key}>{reportSourceCatalog[key].label}</option>)}</select></label>
        <button type="submit" disabled={busy||definitionState!=="ready"||!newSource||!newCode.trim()||!newName.trim()}>Create governed report</button>
      </form>
    </details>}
    <form className="card admin-form reporting-admin-form" onSubmit={e=>{e.preventDefault();execute();}}>
      <h3 className="equipment-form-span">Run governed report</h3>
      <label>Report<select value={selected} disabled={busy||definitionState!=="ready"} onChange={e=>chooseReport(e.target.value)}><option value="">Select report</option>
        {definitions.filter(d=>d.active!==false).map(d=><option key={d.id} value={d.id}>{d.code} — {d.name}</option>)}</select></label>
      <label>Status filter<select value={status} onChange={e=>{setStatus(e.target.value);setSavedViewId("");}} disabled={busy||!definition}><option value="">All approved statuses</option>{allowedStatuses.map(value=><option key={value} value={value}>{statusLabel(value)}</option>)}</select></label>
      <label>Personal saved view<select value={savedViewId} onChange={e=>chooseSavedView(e.target.value)} disabled={busy||!definition||!viewsReady}><option value="">Use current filter</option>{savedViews.map(view=><option key={view.id} value={view.id}>{view.name}</option>)}</select></label>
      <button type="submit" disabled={busy||!definition||definitionState!=="ready"}>{busy?"Working…":"Run report"}</button>
    </form>
    {viewError?.id===selected&&<p role="alert">{viewError.message} <button type="button" disabled={busy} onClick={()=>setViewRevision(n=>n+1)}>Retry views</button></p>}
    <details className="workspace-disclosure"><summary>Manage personal saved views</summary><div className="admin-form workspace-disclosure-content">
      <label>Save current filter as<input value={savedViewName} maxLength={200} onChange={e=>setSavedViewName(e.target.value)} disabled={!definition||busy}/></label>
      <button type="button" onClick={saveView} disabled={busy||!definition||!savedViewName.trim()}>Save personal view</button>
      <button type="button" onClick={deleteView} disabled={busy||!savedViewId}>Delete selected view</button>
    </div></details>
    {message&&<p role="status">{message}</p>}
    <GovernedReportHistory sources={sources} definitions={definitions} canManage={canManage} canExport={canExport}
      selectedExecutionId={executionId} onSelect={setExecutionId} refreshRevision={historyRevision} workspaceBusy={commandBusy} onBusyChange={setDetailBusy}/>
  </section>;
}
