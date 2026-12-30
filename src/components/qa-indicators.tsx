"use client";
import type { QaMeasurementHistoryEntry } from "@/lib/qa/measurement-records";
import { QaIndicatorSchedule } from "./qa-measurement-schedule";
import { QaMeasurementTrends } from "./qa-measurement-trends";
import { QualitySourceFollowUpControl } from "./quality-source-follow-up";
import { QaMeasurementFollowUp } from "./qa-measurement-follow-up";
import {useEffect,useRef,useState,type FormEvent} from "react";
type Indicator={id:string;indicatorNumber:string;title:string;measurementType:string;target:string;warningThreshold:string;frequency:string;direction:string};
type Person={id:string;firstName:string;lastName:string};
export function QaIndicators({plan,onSaved,onPerformanceChanged,initialIndicatorId,initialMeasurementId,initialWindowEnd}:{initialWindowEnd?:string;initialIndicatorId?:string;initialMeasurementId?:string;plan:{id:string;status:string;lockVersion:number;periodStart:string;periodEnd:string};onSaved:()=>void;onPerformanceChanged:()=>void}){
 const [items,setItems]=useState<Indicator[]>([]),[people,setPeople]=useState<Person[]>([]),[canManage,setCanManage]=useState(false),[canEscalate,setCanEscalate]=useState(false),[selected,setSelected]=useState(initialIndicatorId??""),[measurements,setMeasurements]=useState<QaMeasurementHistoryEntry[]>([]),[kind,setKind]=useState("PERCENT"),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false),[revision,setRevision]=useState(0);
 const [measurementsLoading,setMeasurementsLoading]=useState(Boolean(initialIndicatorId));
 const [measurementsFailed,setMeasurementsFailed]=useState(false);
 const [periodStart,setPeriodStart]=useState("");
 const [periodEnd,setPeriodEnd]=useState("");
 const measurementEntry=useRef<HTMLDetailsElement>(null);
 const periodStartInput=useRef<HTMLInputElement>(null);
 const indicator=items.find(i=>i.id===selected);
 const [indicatorsLoaded,setIndicatorsLoaded]=useState(false);
 useEffect(()=>{const c=new AbortController();async function load(){try{const r=await fetch("/api/qa/plans/"+plan.id+"/indicators"+(initialIndicatorId?"?indicatorId="+encodeURIComponent(initialIndicatorId):""),{signal:c.signal,cache:"no-store"});if(!r.ok)throw Error("Unable to load indicators");const b=await r.json();if(!c.signal.aborted){setItems(b.data);setIndicatorsLoaded(true);}const cap=await fetch("/api/qa/capabilities",{signal:c.signal,cache:"no-store"});if(!cap.ok)return;const a=await cap.json();if(c.signal.aborted)return;setCanManage(a.data.canManage===true);setCanEscalate(a.data.canEscalate===true);if(a.data.canManage){const p=await fetch("/api/qa/personnel",{signal:c.signal,cache:"no-store"});if(p.ok){const b=await p.json();if(!c.signal.aborted)setPeople(b.data);}}}catch{if(!c.signal.aborted){setItems([]);setCanManage(false);setCanEscalate(false);setNotice("Unable to load QA indicator workspace");}}}void load();return()=>c.abort();},[plan.id,revision,initialIndicatorId]);
 useEffect(()=>{if(!selected)return;const c=new AbortController();fetch("/api/qa/indicators/"+selected+"/measurements"+(selected===initialIndicatorId&&initialMeasurementId?"?measurementId="+encodeURIComponent(initialMeasurementId):""),{signal:c.signal,cache:"no-store"}).then(async r=>{if(!r.ok)throw Error();const b=await r.json();if(!c.signal.aborted){setMeasurements(b.data);setMeasurementsFailed(false);}}).catch(()=>{if(!c.signal.aborted){setMeasurements([]);setMeasurementsFailed(true);}}).finally(()=>{if(!c.signal.aborted)setMeasurementsLoading(false);});return()=>c.abort();},[selected,revision,initialIndicatorId,initialMeasurementId]);
 async function save(e:FormEvent<HTMLFormElement>,measurement:boolean){e.preventDefault();if(busy)return;const form=e.currentTarget;const d=Object.fromEntries(new FormData(form));const body=measurement?{...d,numerator:Number(d.numerator),denominator:indicator?.measurementType==="PERCENT"?Number(d.denominator):null}:{...d,target:Number(d.target),warningThreshold:Number(d.warningThreshold),denominatorDefinition:kind==="PERCENT"?d.denominatorDefinition:null,expectedLockVersion:plan.lockVersion};setBusy(true);setNotice("");try{const r=await fetch(measurement?"/api/qa/indicators/"+selected+"/measurements":"/api/qa/plans/"+plan.id+"/indicators",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});const b=await r.json();if(!r.ok){setNotice(b.error??"Save rejected");return;}form.reset();setKind("PERCENT");if(measurement){setPeriodStart("");setPeriodEnd("");}setNotice("Saved successfully");setRevision(v=>v+1);if(measurement)onPerformanceChanged();else onSaved();}catch{setNotice("Unable to confirm save; refresh before retrying");}finally{setBusy(false);}}
 function selectIndicator(id: string) {
   setMeasurements([]);
   setMeasurementsLoading(Boolean(id));
   setMeasurementsFailed(false);
   setPeriodStart("");
   setPeriodEnd("");
   setSelected(id);
 }

 return <section>
   <h2>Quality indicators</h2>
   {notice && <p role="status">{notice}</p>}
   <label>Indicator
     <select value={selected} disabled={busy} onChange={event => selectIndicator(event.target.value)}>
       <option value="">Select an indicator</option>
       {selected&&!indicator&&<option value={selected}>Selected indicator</option>}
       {items.map(item => <option key={item.id} value={item.id}>
         {item.indicatorNumber} — {item.title}
       </option>)}
     </select>
   </label>
   {selected&&!indicator&&indicatorsLoaded&&<p role="alert">Selected indicator is unavailable on this plan.</p>}
   {items.length === 500 && <p>Showing up to 500 indicators.</p>}
   {indicator && <>
     <p>Target: {indicator.target} · Warning: {indicator.warningThreshold} · {indicator.direction} · {indicator.frequency} · {indicator.measurementType.replaceAll("_", " ")}</p>
     {canManage && plan.status === "APPROVED" && <details className="workspace-disclosure" key={selected + "-entry"} ref={measurementEntry}>
       <summary>Record measurement</summary>
       <div className="workspace-disclosure-content">
         <form onSubmit={event => void save(event, true)}>
           <fieldset disabled={busy} aria-label="Measurement entry">
             <label>Start date
               <input name="periodStart" type="date" ref={periodStartInput} value={periodStart}
                 onChange={event => setPeriodStart(event.target.value)} required />
             </label>
             <label>End date
               <input name="periodEnd" type="date" value={periodEnd} onChange={event => setPeriodEnd(event.target.value)} required />
             </label>
             <label>{indicator.measurementType === "PERCENT" ? "Numerator" : "Measured value"}
               <input name="numerator" type="number" min="0"
                 step={indicator.measurementType === "DURATION_MINUTES" ? "0.000001" : "1"} required />
             </label>
             {indicator.measurementType === "PERCENT" && <label>Denominator
               <input name="denominator" type="number" min="0" step="1" required />
             </label>}
             <label>Source documentation
               <textarea name="sourceNote" required maxLength={4000} />
             </label>
             <button type="submit">Record measurement</button>
           </fieldset>
         </form>
       </div>
     </details>}
     {["APPROVED", "CLOSED"].includes(plan.status) && <details className="workspace-disclosure" key={selected + "-schedule"} open={selected===initialIndicatorId&&Boolean(initialWindowEnd)||undefined}>
       <summary>Measurement schedule</summary>
       <div className="workspace-disclosure-content">
         <QaIndicatorSchedule initialWindowEnd={selected===initialIndicatorId?initialWindowEnd:undefined} indicatorId={selected} plan={plan} revision={revision}
           canRecord={canManage && !busy && plan.status === "APPROVED"}
           onUseWindow={window => {
             setPeriodStart(window.start);
             setPeriodEnd(window.end);
             if (measurementEntry.current) measurementEntry.current.open = true;
             periodStartInput.current?.focus();
           }} />
       </div>
     </details>}
 <details className="workspace-disclosure" key={selected} open={selected===initialIndicatorId&&(!initialWindowEnd||Boolean(initialMeasurementId))||undefined}>
   <summary>Measurement trends and history</summary>
   <div className="workspace-disclosure-content">
     {measurementsLoading ? <p role="status">Loading measurements…</p> : measurementsFailed ? <p role="alert">Unable to load measurements.</p> : <QaMeasurementTrends key={selected} measurements={measurements} initialMeasurementId={selected===initialIndicatorId?initialMeasurementId:undefined} renderFollowUp={m => m.qualityEvent
   ? <QaMeasurementFollowUp event={m.qualityEvent}/>
   : canEscalate&&["WARNING","OUTSIDE_LIMIT"].includes(m.classification)&&<QualitySourceFollowUpControl source="QA_MEASUREMENT" sourceId={m.id}
       canLink={canEscalate} locked={busy||measurementsLoading} onChanged={()=>{setRevision(v=>v+1);onPerformanceChanged();}} />}/>}
   </div>
 </details></>}{canManage&&plan.status==="DRAFT"&&<details className="workspace-disclosure"><summary>Create quality indicator</summary><div className="workspace-disclosure-content"><form onSubmit={e=>void save(e,false)}><fieldset disabled={busy}><label>Indicator number <input name="indicatorNumber" required maxLength={100}/></label><label>Title <input name="title" required maxLength={300}/></label><label>Description <textarea name="description" required maxLength={4000}/></label><label>Phase <select name="phase">{["PRE_ANALYTICAL","ANALYTICAL","POST_ANALYTICAL","SYSTEM"].map(v=><option key={v}>{v}</option>)}</select></label><label>Owner <select name="ownerUserId" required defaultValue=""><option value="">Select owner</option>{people.map(p=><option key={p.id} value={p.id}>{p.firstName} {p.lastName}</option>)}</select></label><label>Frequency <select name="frequency" defaultValue="MONTHLY">{["WEEKLY","MONTHLY","QUARTERLY","ANNUAL"].map(v=><option key={v}>{v}</option>)}</select></label><label>Measurement type <select name="measurementType" value={kind} onChange={e=>setKind(e.target.value)}>{["PERCENT","COUNT","DURATION_MINUTES"].map(v=><option key={v}>{v}</option>)}</select></label><label>Numerator or value definition <textarea name="numeratorDefinition" required maxLength={2000}/></label>{kind==="PERCENT"&&<label>Denominator definition <textarea name="denominatorDefinition" required maxLength={2000}/></label>}<label>Direction <select name="direction"><option value="LOWER_IS_BETTER">Lower is better</option><option value="HIGHER_IS_BETTER">Higher is better</option></select></label><label>Target <input name="target" type="number" min="0" step="0.000001" required/></label><label>Warning threshold <input name="warningThreshold" type="number" min="0" step="0.000001" required/></label><button type="submit">Create indicator</button></fieldset></form></div></details>}</section>;
}
