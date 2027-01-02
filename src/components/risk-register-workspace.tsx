"use client";
import { useEffect,useRef,useState,type FormEvent } from "react";
import { allowedRiskDispositions,canRecordRiskAssessment,riskSeverity,type RiskDetail,type RiskAssessment } from "@/lib/quality/risk-register";
import {initialRiskFilter,riskRegisterQuery,riskPageCount,riskRegisterExportLimit,riskEditorOptions,verifyRiskRegisterPage,type RiskRegisterFilter,type RiskRegisterPage,type RiskEditorOptions,type RiskRegisterView} from "@/lib/quality/risk-register-scope";
import {downloadCommercialCsvFile} from "@/lib/platform/commercial-csv";
import { QualitySourceFollowUpControl } from "./quality-source-follow-up";

const endpoint="/api/quality/risks";
function label(value:string){return value.replaceAll("_"," ").toLowerCase();}
async function request<T>(url:string,signal?:AbortSignal){
  const response=await fetch(url,{credentials:"same-origin",cache:"no-store",signal});
  const body=await response.json().catch(()=>null);
  if(!response.ok||!body?.data)throw new Error(body?.error??"Unable to load risk records.");
  return body.data as T;
}

export function RiskRegisterWorkspace({initialRiskId}:{initialRiskId?:string}){
  const [selectedId,setSelectedId]=useState(initialRiskId??""),[create,setCreate]=useState(false);
  const [filter,setFilter]=useState(initialRiskFilter),[draft,setDraft]=useState(""),[revision,setRevision]=useState(0);
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const [exportReason,setExportReason]=useState(""),[exporting,setExporting]=useState(false);
  const [reconcile,setReconcile]=useState(false),saving=useRef(false),exportLock=useRef(false);
  const query=riskRegisterQuery(filter),mode=selectedId?"detail":create?"create":"register",key=mode+":"+selectedId+":"+query+":"+revision;
  const [observation,setObservation]=useState<{key:string;data?:RiskRegisterPage;detail?:RiskDetail;options?:RiskEditorOptions}|null>(null);
  const [loadFailure,setLoadFailure]=useState<{key:string;message:string}|null>(null);
  const current=observation?.key===key?observation:null;
  const data=current?.data??null,detail=current?.detail??null,options=current?.options??null;
  const loading=!current&&loadFailure?.key!==key;
  useEffect(()=>{
    const controller=new AbortController();
    async function load(){
      if(mode==="register"){
        const page=verifyRiskRegisterPage(await request<unknown>(endpoint+"?"+query,controller.signal),filter);
        if(controller.signal.aborted)return;
        const last=riskPageCount(page.total);if(filter.page>last){setFilter(previous=>({...previous,page:last}));return;}
        setObservation({key,data:page});
      }else{
        const [record,optionData]=await Promise.all([
          mode==="detail"?request<RiskDetail>(endpoint+"?riskId="+encodeURIComponent(selectedId),controller.signal):Promise.resolve(null),
          request<unknown>(endpoint+"?editOptions=1",controller.signal)]);
        if(controller.signal.aborted)return;
        const editor=riskEditorOptions.parse(optionData);
        if(mode==="detail"&&(!record||record.id!==selectedId||record.history?.[0]?.revision!==record.assessment.revision))throw Error("Risk detail does not match the selected record. Refresh to retry.");
        setObservation({key,detail:record??undefined,options:editor});
      }
      setLoadFailure(null);setReconcile(false);
    }
    void load().catch(problem=>{if(!controller.signal.aborted){setLoadFailure({key,message:problem instanceof Error?problem.message:"Unable to load risk register."});setReconcile(true);}});
    return ()=>controller.abort();
  },[key,mode,query,filter,selectedId]);
  function refresh(){setError("");setRevision(v=>v+1);}
  function openRisk(id:string){setError("");setNotice("");setCreate(false);if(id===selectedId)setRevision(v=>v+1);else setSelectedId(id);}
  function openRegister(){setCreate(false);setSelectedId("");setError("");setNotice("");setRevision(v=>v+1);}
  function apply(patch:Partial<RiskRegisterFilter>){setFilter(previous=>({...previous,...patch,page:1}));setError("");setNotice("");setRevision(v=>v+1);}
  async function exportRegister(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(exportLock.current||!data?.canManage||data.total>riskRegisterExportLimit||!exportReason.trim()||reconcile)return;
    exportLock.current=true;setExporting(true);setError("");setNotice("");
    try{
      const response=await fetch(endpoint,{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"content-type":"application/json"},
        body:JSON.stringify({operation:"EXPORT",...data.filters,reason:exportReason.trim()})});
      if(!response.ok){const body=await response.json().catch(()=>null);throw Error(body?.error??"Unable to export the risk register.");}
      const digest=response.headers.get("X-Content-SHA256")??"",count=response.headers.get("X-Row-Count")??"";
      if(!response.headers.get("Content-Type")?.startsWith("text/csv")||!/^[0-9a-f]{64}$/.test(digest)||!/^(0|[1-9][0-9]*)$/.test(count)||Number(count)>riskRegisterExportLimit)throw Error("Audited risk CSV unavailable.");
      const blob=await response.blob();
      const actual=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await blob.arrayBuffer()))).map(byte=>byte.toString(16).padStart(2,"0")).join("");
      if(actual!==digest)throw Error("Risk CSV did not match its recorded digest. Refresh and retry.");
      downloadCommercialCsvFile("trace-qms-risk-register.csv",blob);setExportReason("");setNotice(`Exported ${count} risks. Export recorded in audit history.`);
    }catch(problem){setError(problem instanceof Error?problem.message:"Unable to export the risk register.");}
    finally{exportLock.current=false;setExporting(false);}
  }
  async function save(event:FormEvent<HTMLFormElement>,operation:"CREATE"|"ASSESS"){
    event.preventDefault();
    if(saving.current||busy||loading||reconcile||exportLock.current||!options?.canManage||(operation==="ASSESS"&&!detail))return;
    const form=event.currentTarget,fields=Object.fromEntries(new FormData(form));
    const payload={...fields,operation,likelihood:Number(fields.likelihood),impact:Number(fields.impact),
      ...(operation==="ASSESS"&&detail?{riskId:detail.id,expectedRevision:detail.assessment.revision}:{})};
    saving.current=true;setBusy(true);setError("");setNotice("");
    try{
      const response=await fetch(endpoint,{method:"POST",credentials:"same-origin",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});
      const body=await response.json().catch(()=>null);
      if(!response.ok){
        if(response.status>=500||response.status===408)throw new Error("Unconfirmed save");
        setError(body?.error??"Unable to record risk assessment.");
        if(response.status===409)setReconcile(true);
        return;
      }
      if(typeof body?.data?.id!=="string"||!Number.isInteger(body.data.revision)||
        (operation==="CREATE"?body.data.revision!==1:body.data.id!==detail?.id||body.data.revision!==(detail?.assessment.revision??0)+1))throw new Error("Unconfirmed save");
      form.reset();setCreate(false);setSelectedId(body.data.id);
      setNotice(operation==="CREATE"?"Risk and initial assessment recorded.":"New assessment revision recorded.");
      refresh();
    }catch{setReconcile(true);setError("Risk save could not be confirmed. Refresh and check the register or assessment history before saving again.");}
    finally{saving.current=false;setBusy(false);}
  }
  const locked=loading||busy||reconcile||exporting;
  const currentError=error||(loadFailure?.key===key?loadFailure.message:"");
  const rows=data?.rows??[];
  return <section className="panel" aria-labelledby="risk-register-heading">
    <div className="panel-header"><h2 id="risk-register-heading">Risk management</h2>
      {!selectedId&&!create&&data?.canManage&&<button type="button" className="primary-button" disabled={locked} onClick={()=>{setCreate(true);setError("");setNotice("");}}>Record risk</button>}
    </div>
    {(selectedId||create)&&<button type="button" className="text-button" disabled={busy||exporting} onClick={openRegister}>Back to risk register</button>}
    <button type="button" className="secondary-button" disabled={busy||loading||exporting} onClick={refresh}>Refresh risk records</button>
    {currentError&&<p role="alert">{currentError}</p>}{notice&&<p role="status">{notice}</p>}{loading&&<p role="status">Loading risk records…</p>}
    {reconcile&&<p role="alert">Refresh and review the current record before another save.</p>}
    {!selectedId&&!create&&<div className="module-section-stack">
      <form className="admin-form" onSubmit={event=>{event.preventDefault();if(!exporting)apply({search:draft.trim()});}}>
        <label>Search risks<input type="search" value={draft} maxLength={200} disabled={exporting} onChange={e=>setDraft(e.target.value)} placeholder="Risk number, process, title or owner"/></label>
        <label>View<select value={filter.view} disabled={exporting} onChange={e=>apply({view:e.target.value as RiskRegisterView})}>
          <option value="CURRENT">Current risks</option><option value="HIGH">High or critical scores</option><option value="OVERDUE">Overdue reviews</option>
          <option value="DUE_SOON">Review due in the next 30 days</option><option value="RETIRED">Retired risks</option><option value="ALL">All risks, including retired</option>
        </select></label>
        <label>Owner<select value={filter.owner} disabled={exporting} onChange={e=>apply({owner:e.target.value as RiskRegisterFilter["owner"]})}><option value="ALL">All owners</option><option value="MINE">Assigned to me</option></select></label>
        <button type="submit" disabled={exporting}>Apply search</button><button type="button" disabled={exporting} onClick={()=>{setDraft("");apply(initialRiskFilter);}}>Clear filters</button>
      </form>
      {filter.search&&<p>Applied search: {filter.search}</p>}
      {data&&<>
      <p aria-label="Risk register counts">Current: {data.counts.current} · High or critical: {data.counts.high} · Overdue: {data.counts.overdue} · Due in 30 days: {data.counts.dueSoon} · Retired: {data.counts.retired}</p>
      <p role="status">{data.total} matching {data.total===1?"risk":"risks"} · As of {data.asOf} (UTC)</p>
      <div className="table-wrap"><table><thead><tr><th>Risk</th><th>Process</th><th>Current score</th><th>Disposition</th><th>Owner</th><th>Review due</th><th>Quality follow-up</th></tr></thead>
        <tbody>{rows.map(risk=><tr key={risk.id}><td><button type="button" className="secondary-button" disabled={locked} onClick={()=>openRisk(risk.id)}>{risk.riskNumber}</button><br/>{risk.title}</td>
          <td>{risk.process}</td><td>{risk.assessment.score} · {riskSeverity(risk.assessment.score)}</td><td>{label(risk.assessment.disposition)}</td>
          <td>{risk.assessment.ownerName}</td><td>{risk.assessment.reviewDueAt}{risk.assessment.disposition!=="RETIRED"&&risk.assessment.reviewDueAt<data.asOf?" · Overdue":""}</td>
          <td>{risk.qualityFollowUp?risk.qualityFollowUp.eventNumber+" · "+label(risk.qualityFollowUp.status):"—"}</td></tr>)}
          {rows.length===0&&<tr><td colSpan={7}>No risks match this view.</td></tr>}</tbody></table></div>
      {(data.page>1||data.total>data.pageSize)&&<nav aria-label="Risk register pages">
        <button type="button" disabled={locked||data.page===1} onClick={()=>setFilter(previous=>({...previous,page:previous.page-1}))}>Previous</button>
        <span> Page {data.page} of {riskPageCount(data.total)} </span>
        <button type="button" disabled={locked||data.page>=riskPageCount(data.total)} onClick={()=>setFilter(previous=>({...previous,page:previous.page+1}))}>Next</button>
      </nav>}
      {data.canManage&&(data.total>riskRegisterExportLimit?<p>Narrow filters to at most 10,000 matching risks before exporting.</p>:<details className="workspace-disclosure"><summary>Export matching risk register</summary>
        <form className="admin-form workspace-disclosure-content" onSubmit={exportRegister}>
          <p>Exports all matching current assessment metadata, not just this page. Counts are refreshed at download. Excludes hazard, controls and rationale narratives.</p>
          <label>Export reason<textarea value={exportReason} onChange={e=>setExportReason(e.target.value)} required maxLength={500} rows={2} disabled={exporting}/></label>
          <button type="submit" disabled={locked||!exportReason.trim()}>{exporting?"Exporting…":"Download risk CSV"}</button>
        </form></details>)}
      </>}
    </div>}
    {create&&options&&!options.canManage&&<p role="alert">Risk management permission required to record a risk.</p>}
    {create&&options?.canManage&&<div className="module-section-stack"><h3>Record risk and initial assessment</h3>
      <form className="admin-form" onSubmit={event=>void save(event,"CREATE")}><fieldset disabled={locked}>
        <label>Risk number<input name="riskNumber" required maxLength={120}/></label><label>Title<input name="title" required maxLength={240}/></label>
        <label>Process or area<input name="process" required maxLength={240}/></label><label>Hazard and potential impact<textarea name="description" required maxLength={5000}/></label>
        <AssessmentFields owners={options.owners}/><button disabled={!options.owners.length}>Record risk</button>
      </fieldset></form></div>}
    {selectedId&&detail?.id===selectedId&&<div className="module-section-stack">
      <h3>{detail.riskNumber} · {detail.title}</h3>
      <p>{detail.process} · {label(detail.assessment.disposition)} · Score {detail.assessment.score} ({riskSeverity(detail.assessment.score)})</p>
      <p>{detail.description}</p>
      <dl className="quality-record-details"><dt>Current owner</dt><dd>{detail.assessment.ownerName}</dd><dt>Review due</dt><dd>{detail.assessment.reviewDueAt}</dd>
        <dt>Controls and treatment</dt><dd>{detail.assessment.controls}</dd><dt>Assessment rationale</dt><dd>{detail.assessment.rationale}</dd></dl>
      <QualitySourceFollowUpControl source="RISK_RECORD" sourceId={detail.id} followUp={detail.qualityFollowUp}
        canLink={Boolean(options?.canManage)&&["OPEN","MITIGATING","MONITORING"].includes(detail.assessment.disposition)} locked={locked} onChanged={refresh}/>
      {options?.canManage&&detail.assessment.disposition!=="RETIRED"&&<details className="workspace-disclosure"><summary>Record reassessment or disposition</summary>
        <form className="admin-form" key={detail.assessment.revision+":"+revision} onSubmit={event=>void save(event,"ASSESS")}><fieldset disabled={locked}>
          <label>Disposition<select name="disposition" required defaultValue={detail.assessment.disposition}>
            {allowedRiskDispositions(detail.assessment.disposition).filter(status=>canRecordRiskAssessment(detail.assessment.disposition,status,detail.qualityFollowUp)).map(status=><option key={status} value={status}>{label(status)}</option>)}
          </select></label>
          {detail.qualityFollowUp&&!detail.qualityFollowUp.signedClosed&&<p>Acceptance or retirement requires signed closure of the linked quality event.</p>}
          <AssessmentFields owners={options.owners} current={detail.assessment}/><button disabled={!options.owners.length}>Save new assessment revision</button>
        </fieldset></form></details>}
      <details className="workspace-disclosure"><summary>Assessment history ({detail.history.length})</summary>
        <div className="workspace-disclosure-content">{detail.history.map(a=><article key={a.revision}><strong>Revision {a.revision} · {label(a.disposition)} · Score {a.score}</strong>
          <p>{a.ownerName} · Review {a.reviewDueAt} · Recorded by {a.recordedByName} on {new Date(a.recordedAt).toLocaleString()}</p>
          <p>Likelihood {a.likelihood} × impact {a.impact}</p><p>{a.controls}</p><p>{a.rationale}</p></article>)}</div>
      </details>
    </div>}
  </section>;
}
function AssessmentFields({owners,current}:{owners:RiskEditorOptions["owners"];current?:RiskAssessment}){
  const [likelihood,setLikelihood]=useState(current?.likelihood??0),[impact,setImpact]=useState(current?.impact??0);
  const scores=[1,2,3,4,5];
  return <>
    <label>Likelihood (1 low – 5 high)<select name="likelihood" required value={likelihood||""} onChange={e=>setLikelihood(Number(e.target.value))}><option value="">Choose</option>{scores.map(s=><option key={s} value={s}>{s}</option>)}</select></label>
    <label>Impact (1 low – 5 high)<select name="impact" required value={impact||""} onChange={e=>setImpact(Number(e.target.value))}><option value="">Choose</option>{scores.map(s=><option key={s} value={s}>{s}</option>)}</select></label>
    {likelihood>0&&impact>0&&<p>Score: {likelihood*impact} · {riskSeverity(likelihood*impact)}</p>}
    <label>Owner<select required name="ownerUserId" defaultValue={current?.ownerUserId??""}><option value="">Select active owner</option>
      {current&&!owners.some(u=>u.id===current.ownerUserId)&&<option disabled value={current.ownerUserId}>Inactive owner — choose a replacement</option>}
      {owners.map(owner=><option key={owner.id} value={owner.id}>{owner.name}</option>)}</select></label>
    <label>Next review date (UTC)<input required type="date" name="reviewDueAt" defaultValue={current?.reviewDueAt??""}/></label>
    <label>Current controls or planned treatment<textarea required name="controls" maxLength={5000} defaultValue={current?.controls??""}/></label>
    <label>Assessment or disposition rationale<textarea required name="rationale" maxLength={2000}/></label>
  </>;
}
