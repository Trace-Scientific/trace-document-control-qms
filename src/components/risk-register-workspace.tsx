"use client";
import { useEffect,useRef,useState,type FormEvent } from "react";
import { allowedRiskDispositions,canRecordRiskAssessment,riskSeverity,type RiskDetail,type RiskRegister,type RiskAssessment } from "@/lib/quality/risk-register";
import { QualitySourceFollowUpControl } from "./quality-source-follow-up";

const endpoint="/api/quality/risks";
function label(value:string){return value.replaceAll("_"," ").toLowerCase();}
async function request<T>(url:string,signal?:AbortSignal){
  const response=await fetch(url,{credentials:"same-origin",cache:"no-store",signal});
  const body=await response.json().catch(()=>null);
  if(!response.ok||!body?.data)throw new Error(body?.error??"Unable to load risk records.");
  return body.data as T;
}

export function RiskRegisterWorkspace({today,initialRiskId}:{today:string;initialRiskId?:string}){
  const [data,setData]=useState<RiskRegister|null>(null),[detail,setDetail]=useState<RiskDetail|null>(null);
  const [selectedId,setSelectedId]=useState(initialRiskId??""),[create,setCreate]=useState(false);
  const [query,setQuery]=useState(""),[view,setView]=useState("current"),[revision,setRevision]=useState(0);
  const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const [reconcile,setReconcile]=useState(false);
  const saving=useRef(false);
  useEffect(()=>{
    const controller=new AbortController();
    void Promise.all([request<RiskRegister>(endpoint,controller.signal),
      selectedId?request<RiskDetail>(endpoint+"?riskId="+encodeURIComponent(selectedId),controller.signal):Promise.resolve(null)])
      .then(([register,record])=>{if(!controller.signal.aborted){setData(register);setDetail(record);setLoading(false);setReconcile(false);}})
      .catch(error=>{if(!controller.signal.aborted){setError(error instanceof Error?error.message:"Unable to load risk register.");setLoading(false);setReconcile(true);}});
    return ()=>controller.abort();
  },[revision,selectedId]);
  function refresh(){setLoading(true);setError("");setRevision(v=>v+1);}
  function openRisk(id:string){setLoading(true);setError("");setNotice("");setCreate(false);setDetail(null);if(id===selectedId)setRevision(v=>v+1);else setSelectedId(id);}
  function openRegister(){setCreate(false);setSelectedId("");setDetail(null);setError("");setNotice("");setLoading(true);setRevision(v=>v+1);}
  async function save(event:FormEvent<HTMLFormElement>,operation:"CREATE"|"ASSESS"){
    event.preventDefault();
    if(saving.current||busy||loading||reconcile||!data?.canManage)return;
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
      if(typeof body?.data?.id!=="string"||!Number.isInteger(body.data.revision))throw new Error("Unconfirmed save");
      form.reset();setCreate(false);setSelectedId(body.data.id);setDetail(null);
      setNotice(operation==="CREATE"?"Risk and initial assessment recorded.":"New assessment revision recorded.");
      refresh();
    }catch{setReconcile(true);setError("Risk save could not be confirmed. Refresh and check the register or assessment history before saving again.");}
    finally{saving.current=false;setBusy(false);}
  }
  const locked=loading||busy||reconcile;
  const rows=(data?.risks??[]).filter(risk=>{
    const a=risk.assessment;
    if(view==="current"&&a.disposition==="RETIRED")return false;
    if(view==="overdue"&&(a.disposition==="RETIRED"||a.reviewDueAt>=today))return false;
    if(view==="high"&&(a.disposition==="RETIRED"||a.score<10))return false;
    const terms=query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return terms.every(term=>`${risk.riskNumber} ${risk.title} ${risk.process} ${a.ownerName}`.toLowerCase().includes(term));
  });
  return <section className="panel" aria-labelledby="risk-register-heading">
    <div className="panel-header"><h2 id="risk-register-heading">Risk management</h2>
      {!selectedId&&!create&&data?.canManage&&<button type="button" className="primary-button" disabled={locked} onClick={()=>{setCreate(true);setError("");setNotice("");}}>Record risk</button>}
    </div>
    {(selectedId||create)&&<button type="button" className="text-button" disabled={busy} onClick={openRegister}>Back to risk register</button>}
    <button type="button" className="secondary-button" disabled={busy||loading} onClick={refresh}>Refresh risk records</button>
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}{loading&&<p role="status">Loading risk records…</p>}
    {reconcile&&<p role="alert">Refresh and review the current record before another save.</p>}
    {!selectedId&&!create&&data&&<div className="module-section-stack">
      <div className="admin-form"><label>Search risks<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Risk number, process, title or owner"/></label>
        <label>View<select value={view} onChange={e=>setView(e.target.value)}><option value="current">Current risks</option><option value="high">High or critical scores</option><option value="overdue">Overdue reviews</option><option value="all">All risks, including retired</option></select></label></div>
      <p role="status">{rows.length} of {data.risks.length} risks</p>
      <div className="table-wrap"><table><thead><tr><th>Risk</th><th>Process</th><th>Current score</th><th>Disposition</th><th>Owner</th><th>Review due</th><th>Quality follow-up</th></tr></thead>
        <tbody>{rows.map(risk=><tr key={risk.id}><td><button type="button" className="secondary-button" disabled={locked} onClick={()=>openRisk(risk.id)}>{risk.riskNumber}</button><br/>{risk.title}</td>
          <td>{risk.process}</td><td>{risk.assessment.score} · {riskSeverity(risk.assessment.score)}</td><td>{label(risk.assessment.disposition)}</td>
          <td>{risk.assessment.ownerName}</td><td>{risk.assessment.reviewDueAt}{risk.assessment.disposition!=="RETIRED"&&risk.assessment.reviewDueAt<today?" · Overdue":""}</td>
          <td>{risk.qualityFollowUp?risk.qualityFollowUp.eventNumber+" · "+label(risk.qualityFollowUp.status):"—"}</td></tr>)}
          {rows.length===0&&<tr><td colSpan={7}>No risks match this view.</td></tr>}</tbody></table></div>
    </div>}
    {create&&data?.canManage&&<div className="module-section-stack"><h3>Record risk and initial assessment</h3>
      <form className="admin-form" onSubmit={event=>void save(event,"CREATE")}><fieldset disabled={locked}>
        <label>Risk number<input name="riskNumber" required maxLength={120}/></label><label>Title<input name="title" required maxLength={240}/></label>
        <label>Process or area<input name="process" required maxLength={240}/></label><label>Hazard and potential impact<textarea name="description" required maxLength={5000}/></label>
        <AssessmentFields owners={data.owners}/><button disabled={!data.owners.length}>Record risk</button>
      </fieldset></form></div>}
    {selectedId&&detail?.id===selectedId&&<div className="module-section-stack">
      <h3>{detail.riskNumber} · {detail.title}</h3>
      <p>{detail.process} · {label(detail.assessment.disposition)} · Score {detail.assessment.score} ({riskSeverity(detail.assessment.score)})</p>
      <p>{detail.description}</p>
      <dl className="quality-record-details"><dt>Current owner</dt><dd>{detail.assessment.ownerName}</dd><dt>Review due</dt><dd>{detail.assessment.reviewDueAt}</dd>
        <dt>Controls and treatment</dt><dd>{detail.assessment.controls}</dd><dt>Assessment rationale</dt><dd>{detail.assessment.rationale}</dd></dl>
      <QualitySourceFollowUpControl source="RISK_RECORD" sourceId={detail.id} followUp={detail.qualityFollowUp}
        canLink={Boolean(data?.canManage)&&["OPEN","MITIGATING","MONITORING"].includes(detail.assessment.disposition)} locked={locked} onChanged={refresh}/>
      {data?.canManage&&detail.assessment.disposition!=="RETIRED"&&<details className="workspace-disclosure"><summary>Record reassessment or disposition</summary>
        <form className="admin-form" key={detail.assessment.revision+":"+revision} onSubmit={event=>void save(event,"ASSESS")}><fieldset disabled={locked}>
          <label>Disposition<select name="disposition" required defaultValue={detail.assessment.disposition}>
            {allowedRiskDispositions(detail.assessment.disposition).filter(status=>canRecordRiskAssessment(detail.assessment.disposition,status,detail.qualityFollowUp)).map(status=><option key={status} value={status}>{label(status)}</option>)}
          </select></label>
          {detail.qualityFollowUp&&!detail.qualityFollowUp.signedClosed&&<p>Acceptance or retirement requires signed closure of the linked quality event.</p>}
          <AssessmentFields owners={data.owners} current={detail.assessment}/><button disabled={!data.owners.length}>Save new assessment revision</button>
        </fieldset></form></details>}
      <details className="workspace-disclosure"><summary>Assessment history ({detail.history.length})</summary>
        <div className="workspace-disclosure-content">{detail.history.map(a=><article key={a.revision}><strong>Revision {a.revision} · {label(a.disposition)} · Score {a.score}</strong>
          <p>{a.ownerName} · Review {a.reviewDueAt} · Recorded by {a.recordedByName} on {new Date(a.recordedAt).toLocaleString()}</p>
          <p>Likelihood {a.likelihood} × impact {a.impact}</p><p>{a.controls}</p><p>{a.rationale}</p></article>)}</div>
      </details>
    </div>}
  </section>;
}
function AssessmentFields({owners,current}:{owners:RiskRegister["owners"];current?:RiskAssessment}){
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
