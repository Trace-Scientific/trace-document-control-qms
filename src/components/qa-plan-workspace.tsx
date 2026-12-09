"use client";
import {useEffect,useState} from "react";
import {QaIndicators} from "./qa-indicators";
import {QaManagementReviewInput} from "./qa-management-review-input";
import {QaPerformanceReport} from "./qa-performance-report";
import {QaPerformance} from "./qa-performance";
import {QaPlanActions} from "./qa-plan-actions";
type Plan={periodType:string;id:string;planNumber:string;title:string;periodStart:string;periodEnd:string;status:string;lockVersion:number};
type Objective={id:string;title:string;description:string;phase:string;reviewDueOn:string;firstName:string;lastName:string};
type Detail=Plan&{objectives:Objective[]};
const labels:Record<string,string>={DRAFT:"Draft",IN_REVIEW:"In review",APPROVED:"Approved",CANCELLED:"Cancelled",CLOSED:"Closed",PRE_ANALYTICAL:"Pre-analytical",ANALYTICAL:"Analytical",POST_ANALYTICAL:"Post-analytical",SYSTEM:"Quality system"};
export function QaPlanWorkspace(){
 const [performanceRevision,setPerformanceRevision]=useState(0);
 const [plans,setPlans]=useState<Plan[]>([]),[selected,setSelected]=useState(""),[detail,setDetail]=useState<Detail|null>(null),[error,setError]=useState(""),[detailError,setDetailError]=useState(""),[loading,setLoading]=useState(true),[revision,setRevision]=useState(0);
 useEffect(()=>{const controller=new AbortController();fetch("/api/qa/plans",{cache:"no-store",signal:controller.signal}).then(async r=>{if(!r.ok)throw new Error(r.status===403?"QA read permission required":"Unable to load QA plans");return r.json();}).then(r=>{setPlans(r.data);setError("");}).catch(e=>{if(!controller.signal.aborted)setError(e.message);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});return()=>controller.abort();},[revision]);
 useEffect(()=>{if(!selected)return;const controller=new AbortController();fetch("/api/qa/plans/"+encodeURIComponent(selected),{cache:"no-store",signal:controller.signal}).then(async r=>{if(!r.ok)throw new Error("Unable to load selected plan");return r.json();}).then(r=>setDetail(r.data)).catch(e=>{if(!controller.signal.aborted)setDetailError(e.message);});return()=>controller.abort();},[selected,revision]);
 function openPlan(id:string){
   if(id===selected)return;
   setDetail(null);
   setDetailError("");
   setSelected(id);
 }
 return <section className="client-billing-center"><h1>Quality Assurance Program</h1><p>Annual, monthly and custom plans, assigned quality objectives and review status.</p><button type="button" onClick={()=>{setLoading(true);setDetail(null);setDetailError("");setRevision(v=>v+1);}}>Refresh plans</button>{loading?<p role="status">Loading QA plans...</p>:error?<p role="alert">{error}</p>:<><QaPerformance revision={revision+performanceRevision} onOpenPlan={openPlan}/><h2>QA plans</h2>{plans.length===0?<p>No QA plans recorded.</p>:<><p>Showing up to 100 recent plans.</p><label>Choose a plan <select value={selected} onChange={e=>openPlan(e.target.value)}><option value="">Select a QA plan</option>{detail?.id===selected&&!plans.some(p=>p.id===selected)&&<option value={detail.id}>{detail.planNumber} — {detail.title}</option>}{plans.map(p=><option key={p.id} value={p.id}>{p.planNumber} — {p.title} [{p.periodType}] ({labels[p.status]??p.status})</option>)}</select></label></>}</>}{detailError&&<p role="alert">{detailError}</p>}{!loading&&!error&&selected&&detail?.id===selected&&<section><h2>{detail.title}</h2><p>{detail.planNumber} · {labels[detail.status]??detail.status}</p><p>{detail.periodStart} to {detail.periodEnd}</p><QaPerformanceReport key={detail.id} plan={detail}/>{["APPROVED","CLOSED"].includes(detail.status)&&<QaManagementReviewInput key={detail.id+"-management-review"} plan={detail}/>}<h3>Quality objectives</h3>{detail.objectives.length===0?<p>No objectives assigned.</p>:<ul>{detail.objectives.map(o=><li key={o.id}><strong>{o.title}</strong><p>{labels[o.phase]??o.phase} · Review due {o.reviewDueOn}</p><p>Owner: {o.firstName} {o.lastName}</p><p>{o.description}</p></li>)}</ul>}</section>}{!loading&&!error&&detail?.id===selected&&<QaIndicators key={selected} plan={detail} onSaved={()=>setRevision(v=>v+1)} onPerformanceChanged={()=>setPerformanceRevision(v=>v+1)}/>}{!loading&&!error&&<QaPlanActions parents={plans} key={selected} plan={detail?.id===selected?detail:null} onSaved={()=>{setDetail(null);setDetailError("");setRevision(v=>v+1);}}/>}</section>;
}
