"use client";

import {useEffect,useRef,useState} from "react";
import type {TrainingEvidenceKind,TrainingEvidencePage,TrainingEvidenceRow} from "@/lib/training/evidence-history";
import {downloadCommercialCsvFile} from "@/lib/platform/commercial-csv";

type EvidenceRow=Omit<TrainingEvidenceRow,"eventAt">&{eventAt:string};
type Page=Omit<TrainingEvidencePage,"observedAt"|"rows">&{observedAt:string;rows:EvidenceRow[]};
type Course={id:string;code:string;title:string};
export type TrainingEvidenceTarget={id:string;label:string;kind:TrainingEvidenceKind};
const endpoint="/api/training/evidence-history";
const defaults={status:"ALL",query:"",courseId:"",start:"",end:""};
const completionStatuses={ALL:"All completion records",ATTACHED:"Any linked attachment",AVAILABLE:"Available attachment",UNAVAILABLE:"Unavailable attachment",MISSING:"No attachment"};
const assessmentStatuses={ALL:"All attempts",PASSED:"Recorded pass",NOT_PASSED:"Not passed",OTHER_VERSION:"Assignment binding requires review"};
const bindingLabels={EXACT:"Exact assignment binding",OTHER_VERSION:"Different or unpinned assigned version",UNPINNED:"Legacy unpinned assignment",INCONSISTENT:"Employee or course binding mismatch"};
const attachmentLabels={AVAILABLE:"Available",UNAVAILABLE:"Unavailable",MISSING:"Not attached"};
const utc=(value:string)=>value.replace("T"," ").replace(/\.\d+Z$/," UTC");

export function TrainingEvidenceTable({kind,rows,onOpenAssignment}:{kind:TrainingEvidenceKind;rows:EvidenceRow[];onOpenAssignment:(id:string)=>void}){
  return <div className="table-wrap"><table aria-label={kind==="COMPLETIONS"?"Training completion history":"Training assessment history"}>
    <thead><tr><th scope="col">Employee</th><th scope="col">Course and assignment</th><th scope="col">Event at (UTC)</th>
      <th scope="col">{kind==="COMPLETIONS"?"Recorded completion":"Recorded assessment outcome"}</th><th scope="col">{kind==="COMPLETIONS"?"Linked evidence":"Publication binding"}</th></tr></thead>
    <tbody>{rows.map(row=><tr key={row.id}>
      <td>{row.employeeLabel??row.employeeId}</td>
      <td>{row.courseCode} · {row.courseTitle}<div>Assignment status: {row.assignmentStatus}</div>
        <button type="button" className="link-button" onClick={()=>onOpenAssignment(row.assignmentId)}>Open assignment</button>
      </td><td><time dateTime={row.eventAt}>{utc(row.eventAt)}</time></td>
      <td>{kind==="COMPLETIONS"?row.result??"No result text":<>{row.passed?"Passed":"Not passed"} · {row.scorePercent}% ({row.correctCount}/{row.questionCount})<div>Required: {row.passingScorePercent}%</div></>}</td>
      <td>{kind==="COMPLETIONS"?<>
        {row.attachmentState?attachmentLabels[row.attachmentState]:"Unknown"}{row.fileName&&<div>{row.fileName}</div>}
        <div>{row.assignedVersion===null?"No recorded assigned publication":"Assigned version "+row.assignedVersion}</div>
      </>:<>Attempt version {row.attemptVersion??"unknown"} · Assigned version {row.assignedVersion??"unrecorded"}</>}
        <div>{bindingLabels[row.bindingStatus]}</div>
      </td>
    </tr>)}</tbody>
  </table></div>;
}

export function TrainingEvidenceHistory({canManage,courses,target,onClearTarget,onReturn,onOpenAssignment}:{
  canManage:boolean;courses:Course[];target:TrainingEvidenceTarget|null;onClearTarget:()=>void;onReturn:()=>void;onOpenAssignment:(id:string)=>void;
}){
  const [kind,setKind]=useState<TrainingEvidenceKind>(target&&canManage?target.kind:"COMPLETIONS");
  const [draft,setDraft]=useState(defaults),[applied,setApplied]=useState(defaults),[page,setPage]=useState(1),[revision,setRevision]=useState(0);
  const [response,setResponse]=useState<{key:string;data:Page}|null>(null),[failure,setFailure]=useState<{key:string;message:string}|null>(null);
  const [filterError,setFilterError]=useState(""),[reason,setReason]=useState(""),[exporting,setExporting]=useState(false),[exportMessage,setExportMessage]=useState("");
  const heading=useRef<HTMLHeadingElement>(null),exportLock=useRef(false);
  const filters={kind,status:applied.status,query:applied.query,...(applied.courseId?{courseId:applied.courseId}:{}),
    ...(applied.start?{start:applied.start}:{}),...(applied.end?{end:applied.end}:{}),...(target?{assignmentId:target.id}:{})};
  const scope=new URLSearchParams(filters).toString(),key=scope+"&page="+page+":"+revision;
  const data=response?.key===key?response.data:null,error=failure?.key===key?failure.message:"";
  useEffect(()=>{if(target)heading.current?.focus();},[target]);
  useEffect(()=>{
    const controller=new AbortController();
    void fetch(endpoint+"?"+scope+"&page="+page,{cache:"no-store",signal:controller.signal}).then(async res=>{
      const body=await res.json().catch(()=>null);
      if(!res.ok||!body?.data)throw Error(body?.error??"Training evidence unavailable.");
      if(controller.signal.aborted)return;
      const next=body.data as Page,last=Math.max(1,Math.min(1000000,Math.ceil(next.total/next.pageSize)));
      if(page>last){setPage(last);return;}
      setResponse({key,data:next});setFailure(null);
    }).catch(err=>{if(!controller.signal.aborted){setFailure({key,message:err instanceof Error?err.message:"Training evidence unavailable."});setResponse(null);}});
    return()=>controller.abort();
  },[key,scope,page]);
  function changeKind(next:TrainingEvidenceKind){
    if(kind===next||exporting)return;
    setKind(next);setDraft({...draft,status:"ALL"});setApplied({...applied,status:"ALL"});setPage(1);setExportMessage("");setFilterError("");
  }
  async function exportCsv(){
    if(exportLock.current||!data||!reason.trim())return;
    exportLock.current=true;setExporting(true);setExportMessage("");
    try{
      const res=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...filters,reason:reason.trim()})});
      if(!res.ok){const body=await res.json().catch(()=>null);throw Error(body?.error??"Training evidence export failed.");}
      if(!res.headers.get("content-type")?.startsWith("text/csv"))throw Error("Evidence CSV unavailable.");
      downloadCommercialCsvFile(kind==="COMPLETIONS"?"trace-qms-training-completions.csv":"trace-qms-training-assessments.csv",await res.blob());
      setReason("");setExportMessage("Export downloaded and recorded in the audit history.");
    }catch(err){setExportMessage(err instanceof Error?err.message:"Training evidence export failed.");}
    finally{exportLock.current=false;setExporting(false);}
  }
  return <section className="module-section-stack" aria-labelledby="training-evidence-heading">
    <div className="section-heading"><h3 id="training-evidence-heading" tabIndex={-1} ref={heading}>Training evidence history</h3></div>
    {target&&<div><p>Exact assignment: {target.label}</p><div className="module-action-row">
      <button type="button" disabled={exporting} onClick={onReturn}>Back to training assignments</button>
      <button type="button" disabled={exporting} onClick={onClearTarget}>Show evidence for all assignments</button>
    </div></div>}
    {canManage&&<nav className="module-subnav" aria-label="Training evidence types">
      <button type="button" className={kind==="COMPLETIONS"?"active":""} aria-pressed={kind==="COMPLETIONS"} disabled={exporting} onClick={()=>changeKind("COMPLETIONS")}>Completion records</button>
      <button type="button" className={kind==="ASSESSMENTS"?"active":""} aria-pressed={kind==="ASSESSMENTS"} disabled={exporting} onClick={()=>changeKind("ASSESSMENTS")}>Assessment attempts</button>
    </nav>}
    <p>{kind==="COMPLETIONS"?"Officially recorded training completions. Attachment availability is observed now; an attachment does not establish competency or current qualification.":"Recorded assessment attempts, including prior attempts and different publications. A pass is not an official training completion, certificate or current competency qualification."}</p>
    <form className="admin-form" onSubmit={event=>{
      event.preventDefault();if(draft.start&&draft.end&&draft.start>draft.end){setFilterError("Enter a through date on or after the from date.");return;}
      setFilterError("");setExportMessage("");setApplied({...draft,query:draft.query.trim()});setPage(1);
    }}>
      <label>Search evidence<input type="search" maxLength={200} value={draft.query} disabled={exporting} onChange={event=>setDraft({...draft,query:event.target.value})} placeholder="Employee reference, course, or assignment"/></label>
      <label>Course<select value={draft.courseId} disabled={exporting} onChange={event=>setDraft({...draft,courseId:event.target.value})}><option value="">All courses</option>
        {courses.map(course=><option key={course.id} value={course.id}>{course.code} · {course.title}</option>)}</select></label>
      <label>{kind==="COMPLETIONS"?"Evidence attachment":"Assessment outcome"}<select value={draft.status} disabled={exporting} onChange={event=>setDraft({...draft,status:event.target.value})}>
        {Object.entries(kind==="COMPLETIONS"?completionStatuses:assessmentStatuses).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
      <label>From (UTC)<input type="date" value={draft.start} max={draft.end||"9999-12-31"} disabled={exporting} onChange={event=>setDraft({...draft,start:event.target.value})}/></label>
      <label>Through (UTC)<input type="date" value={draft.end} min={draft.start||"0001-01-01"} max="9999-12-31" disabled={exporting} onChange={event=>setDraft({...draft,end:event.target.value})}/></label>
      <button type="submit" disabled={exporting}>Apply evidence filters</button>
      <button type="button" disabled={exporting} onClick={()=>{setDraft(defaults);setApplied(defaults);setPage(1);setFilterError("");setExportMessage("");}}>Clear filters</button>
    </form>
    {filterError&&<p role="alert">{filterError}</p>}
    <button type="button" disabled={exporting||(!data&&!error)} onClick={()=>{setRevision(n=>n+1);setExportMessage("");}}>Refresh evidence</button>
    {error?<p role="alert">{error}</p>:!data?<p role="status">Loading training evidence…</p>:<>
      <p role="status">{data.total} matching {kind==="COMPLETIONS"?"completions":"assessment attempts"} · Page {page} of {Math.max(1,Math.ceil(data.total/data.pageSize))}</p>
      <p>Observed <time dateTime={data.observedAt}>{utc(data.observedAt)}</time>. {!data.employeeNamesVisible&&"Personnel names require Personnel read access; employee references are shown."}</p>
      {data.rows.length?<TrainingEvidenceTable kind={kind} rows={data.rows} onOpenAssignment={onOpenAssignment}/>:<p>No training evidence matches the applied filters.</p>}
      <div className="module-action-row">
        <button type="button" disabled={page===1||exporting} onClick={()=>setPage(p=>p-1)}>Previous page</button>
        <button type="button" disabled={!data.hasMore||page>=1000000||exporting} onClick={()=>setPage(p=>p+1)}>Next page</button>
      </div>
      {canManage&&<details className="workspace-disclosure"><summary>Export all matching evidence CSV</summary>
        <form className="admin-form workspace-disclosure-content" onSubmit={event=>{event.preventDefault();void exportCsv();}}>
          <label>Export reason<textarea required rows={2} maxLength={500} value={reason} disabled={exporting} onChange={event=>setReason(event.target.value)}/></label>
          <p>The export uses the applied filters, includes up to 10,000 records, and records the reason and file digest. No assessment answers or file contents are exported.</p>
          <button type="submit" disabled={!reason.trim()||exporting}>{exporting?"Exporting…":"Download evidence CSV"}</button>
          {exportMessage&&<p role="status">{exportMessage}</p>}
        </form>
      </details>}
    </>}
  </section>;
}
