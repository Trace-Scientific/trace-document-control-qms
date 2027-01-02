"use client";

import {useEffect,useRef,useState,type FormEvent} from "react";
import {submitWorkspaceChange} from "@/lib/workspace-submission";
import {downloadCommercialCsvFile} from "@/lib/platform/commercial-csv";
import {registerFilters,verifyRegister,verifyDetail,jobOptions,lastPage,pageSize,type Filters,type RegisterPage,type DetailPage} from "@/lib/personnel/personnel-register-scope";
const endpoint="/api/personnel/register";
const defaultFilters=registerFilters.parse({});
const statusLabel={ACTIVE:"Active",INACTIVE:"Inactive",TERMINATED:"Terminated"};
type Section="library"|"detail"|"employee"|"jobs";
type Action="assign"|"ACTIVE"|"INACTIVE"|"TERMINATED"|"end"|"";
type Job={id:string;code:string;title:string};
const dateLabel=(value:string|null)=>value?new Date(value+"T00:00:00Z").toLocaleDateString("en-US",{timeZone:"UTC"}):"—";
async function read(path:string,signal:AbortSignal){
  const res=await fetch(endpoint+"?"+path,{credentials:"same-origin",cache:"no-store",signal});
  if(!res.ok)throw Error(res.status===404?"Employee unavailable.":res.status===403?"Personnel access denied.":"Unable to load personnel records.");
  return (await res.json()).data as unknown;
}
export function PersonnelManagementWorkspace({canManage,initialEmployeeId}:{canManage:boolean;initialEmployeeId?:string}){
  const [section,setSection]=useState<Section>(initialEmployeeId?"detail":"library");
  const [selected,setSelected]=useState(initialEmployeeId?.toLowerCase()??"");
  const [filters,setFilters]=useState<Filters>(defaultFilters),[draft,setDraft]=useState<Filters>(defaultFilters);
  const [page,setPage]=useState(1),[historyPage,setHistoryPage]=useState(1),[view,setView]=useState<"ACTIVE"|"ALL">("ACTIVE");
  const [revision,setRevision]=useState(0),[action,setAction]=useState<Action>(""),[endingId,setEndingId]=useState("");
  const [register,setRegister]=useState<{key:string;data:RegisterPage}|null>(null),[detail,setDetail]=useState<{key:string;data:DetailPage}|null>(null);
  const [failure,setFailure]=useState<{key:string;message:string}|null>(null);
  const [options,setOptions]=useState<{key:string;rows:Job[]}|null>(null),[optionError,setOptionError]=useState("");
  const [notice,setNotice]=useState(""),[saveError,setSaveError]=useState(""),[pending,setPending]=useState(false),[uncertain,setUncertain]=useState(false),[showExport,setShowExport]=useState(false);
  const inFlight=useRef(false);
  const query=new URLSearchParams({...filters,page:String(page)}).toString();
  const detailQuery=new URLSearchParams({detailId:selected,view,page:String(historyPage)}).toString();
  const key=(section==="detail"?detailQuery:query)+":"+revision+":"+canManage;
  const listing=section==="library"&&register?.key===key?register.data:null;
  const person=section==="detail"&&detail?.key===key?detail.data:null;
  const error=failure?.key===key?failure.message:"";
  const loading=(section==="library"&&!listing||section==="detail"&&!person)&&!error;
  const allowManage=canManage&&(section==="library"?listing?.canManage===true:section==="detail"?person?.canManage===true:true);
  const blocked=pending||uncertain||loading||Boolean(error);
  const jobs=options?.key===key?options.rows:null;
  useEffect(()=>{
    if(section!=="library"&&section!=="detail")return;
    const req=new AbortController();
    void (async()=>{
      try{
        if(section==="library"){
          const data=verifyRegister(await read(query,req.signal),registerFilters.parse(Object.fromEntries(Array.from(new URLSearchParams(query).entries()).filter(([k])=>k!=="page"))),page,canManage);
          if(req.signal.aborted)return;
          if(page>lastPage(data.total)){setPage(lastPage(data.total));return;}
          setRegister({key,data});
        }else{
          const data=verifyDetail(await read(detailQuery,req.signal),{detailId:selected,view,page:historyPage},canManage);
          if(req.signal.aborted)return;
          if(historyPage>lastPage(data.total)){setHistoryPage(lastPage(data.total));return;}
          setDetail({key,data});
        }
        setFailure(null);
      }catch(e){if(!req.signal.aborted)setFailure({key,message:e instanceof Error?e.message:"Personnel data unavailable."});}
    })();
    return()=>req.abort();
  },[section,query,detailQuery,key,page,historyPage,canManage,selected,view]);
  useEffect(()=>{
    if(section!=="detail"||action!=="assign"||!allowManage)return;
    const req=new AbortController();
    void read("jobOptions=1",req.signal).then(value=>{if(!req.signal.aborted){setOptions({key,rows:jobOptions.parse(value)});setOptionError("");}}).catch(()=>{if(!req.signal.aborted)setOptionError("Active job descriptions could not be loaded. Refresh to retry.");});
    return()=>req.abort();
  },[section,action,allowManage,key]);
  function refresh(){if(uncertain){window.location.reload();return;}setFailure(null);setOptionError("");setRevision(v=>v+1);setUncertain(false);setAction("");setEndingId("");}
  function navigate(next:Section){setSection(next);setAction("");setEndingId("");setShowExport(false);setSaveError("");setRevision(v=>v+1);}
  function open(id:string){setSelected(id);setHistoryPage(1);setView("ACTIVE");navigate("detail");}
  async function save(path:string,input:object,success:string,form?:HTMLFormElement){
    if(!allowManage||blocked||inFlight.current)return;
    inFlight.current=true;setPending(true);setNotice("");setSaveError("");
    try{
      const result=await submitWorkspaceChange(path,input,"Personnel change could not be saved.");
      if(result.status==="rejected"){setSaveError(result.message);return;}
      if(result.status==="unconfirmed"){setUncertain(true);setSaveError("The change could not be confirmed. Reload and review the affected records before retrying.");return;}
      form?.reset();setNotice(success);refresh();
      if(section==="employee"){setSelected(result.id);setHistoryPage(1);setView("ACTIVE");navigate("detail");}
    }finally{setPending(false);inFlight.current=false;}
  }
  async function exportRegister(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!listing||!allowManage||blocked||inFlight.current||JSON.stringify(draft)!==JSON.stringify(filters))return;
    const reason=String(new FormData(event.currentTarget).get("reason")??"").trim();if(!reason)return;
    inFlight.current=true;setPending(true);setSaveError("");setNotice("");
    try{
      const res=await fetch(endpoint,{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({...filters,reason})});
      if(!res.ok){const body=await res.json().catch(()=>null);throw Error(body?.error||"Register export failed.");}
      const blob=await res.blob(),digest=await crypto.subtle.digest("SHA-256",await blob.arrayBuffer());
      const sha=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
      if(res.headers.get("X-Content-SHA256")!==sha||!blob.type.startsWith("text/csv"))throw Error("Register export integrity could not be confirmed.");
      downloadCommercialCsvFile("trace-qms-personnel-register.csv",blob);setShowExport(false);setNotice("Filtered personnel register downloaded with audit evidence.");
    }catch(e){setSaveError(e instanceof Error?e.message:"Register export failed.");}
    finally{inFlight.current=false;setPending(false);}
  }
  const paging=(current:number,total:number,change:(n:number)=>void)=><div className="section-heading"><span>{total?((current-1)*pageSize+1)+"–"+Math.min(current*pageSize,total):"0"} of {total}</span><div><button type="button" disabled={pending||current===1} onClick={()=>change(current-1)}>Previous</button> <button type="button" disabled={pending||current>=lastPage(total)} onClick={()=>change(current+1)}>Next</button></div></div>;
  const ending=person?.rows.find(row=>row.id===endingId&&!row.endedAt);
  return <section className="workspace-section" aria-labelledby="personnel-management-heading">
    <div className="section-heading"><div><h2 id="personnel-management-heading">Personnel management</h2></div><button type="button" disabled={pending} onClick={refresh}>Refresh records</button></div>
    <nav className="module-subnav" aria-label="Personnel management sections">
      <button type="button" className={section==="library"||section==="detail"?"active":""} disabled={pending} onClick={()=>navigate("library")}><strong>Personnel library</strong></button>
      {canManage&&<><button type="button" className={section==="employee"?"active":""} disabled={pending||uncertain} onClick={()=>navigate("employee")}><strong>Add employee</strong></button>
      <button type="button" disabled={pending||uncertain} onClick={()=>{const f={...defaultFilters,status:"ACTIVE" as const};setFilters(f);setDraft(f);setPage(1);navigate("library");}}><strong>Job assignments</strong><span>Select an active employee</span></button>
      <button type="button" className={section==="jobs"?"active":""} disabled={pending||uncertain} onClick={()=>navigate("jobs")}><strong>Job descriptions</strong></button></>}
    </nav>
    <div role="status">{pending?"Saving or downloading…":loading?"Loading personnel records…":notice}</div>
    {error&&<p role="alert">{error}</p>}{saveError&&<p role="alert">{saveError}</p>}
    {uncertain&&<p role="alert">Reload and review the affected records before making another change.</p>}
    {section==="library"&&<div className="module-section-stack">
      <form className="admin-form" onSubmit={event=>{event.preventDefault();const normalized=registerFilters.parse(draft);setFilters(normalized);setDraft(normalized);setPage(1);setShowExport(false);}}>
        <label>Search personnel<input type="search" maxLength={200} disabled={pending} value={draft.query} onChange={e=>setDraft({...draft,query:e.target.value})} placeholder="Employee number, name, or status"/></label>
        <label>Employee status<select disabled={pending} value={draft.status} onChange={e=>setDraft({...draft,status:e.target.value as Filters["status"]})}><option value="ALL">All statuses</option><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option><option value="TERMINATED">Terminated</option></select></label>
        <label>Assignment coverage<select disabled={pending} value={draft.assignment} onChange={e=>setDraft({...draft,assignment:e.target.value as Filters["assignment"]})}><option value="ALL">All employees</option><option value="ASSIGNED">Has active assignments</option><option value="UNASSIGNED">No active assignments</option><option value="MISSING_PRIMARY">No active primary assignment</option></select></label>
        <button type="submit" disabled={pending}>Apply filters</button>
      </form>
      {listing&&<>
        <div className="section-heading"><div><strong>{listing.counts.all} employees</strong><p>{listing.counts.active} active · {listing.counts.inactive} inactive · {listing.counts.terminated} terminated</p></div>
          {allowManage&&<button type="button" disabled={blocked||JSON.stringify(draft)!==JSON.stringify(filters)} onClick={()=>setShowExport(v=>!v)}>Export filtered register</button>}</div>
        {showExport&&allowManage&&<form className="admin-form" onSubmit={exportRegister}><label>Export reason<textarea name="reason" maxLength={500} required disabled={blocked}/></label><button type="submit" disabled={blocked||JSON.stringify(draft)!==JSON.stringify(filters)}>Download CSV</button></form>}
        <div className="table-wrap"><table><thead><tr><th>Employee</th><th>Name</th><th>Status</th><th>Hire date</th><th>Active assignments</th><th>Primary assignment</th><th>Details</th></tr></thead><tbody>
          {listing.rows.map(row=><tr key={row.id}><th scope="row">{row.employeeNumber}</th><td>{row.lastName}, {row.firstName}</td><td>{statusLabel[row.status]}</td><td>{dateLabel(row.hireDate)}</td><td>{row.activeAssignmentCount}</td><td>{row.primaryAssignmentCount?"Assigned":"Not assigned"}</td><td><button type="button" disabled={pending} onClick={()=>open(row.id)} aria-label={"Open "+row.employeeNumber}>Open employee</button></td></tr>)}
          {!listing.rows.length&&<tr><td colSpan={7}>No personnel match the applied filters.</td></tr>}
        </tbody></table></div>{paging(page,listing.total,setPage)}
      </>}
    </div>}
    {section==="detail"&&<div className="module-section-stack"><button type="button" disabled={pending} onClick={()=>navigate("library")}>Back to personnel library</button>
      {person&&<><div className="section-heading"><div><h3>{person.employee.firstName} {person.employee.lastName}</h3><p>{person.employee.employeeNumber} · {statusLabel[person.employee.status]} · Hire date {dateLabel(person.employee.hireDate)}{person.employee.terminationDate?" · Terminated "+dateLabel(person.employee.terminationDate):""}</p></div>
        {allowManage&&person.employee.status==="ACTIVE"&&<button type="button" disabled={blocked||action==="assign"} onClick={()=>{setEndingId("");setOptions(null);setOptionError("");setAction("assign");}}>Assign a job</button>}</div>
        {allowManage&&person.employee.status!=="TERMINATED"&&<div><label>Employee status action<select disabled={blocked} value={["ACTIVE","INACTIVE","TERMINATED"].includes(action)?action:""} onChange={e=>{setEndingId("");setAction(e.target.value as Action);}}><option value="">Choose action</option>{person.employee.status==="ACTIVE"?<option value="INACTIVE">Mark inactive</option>:<option value="ACTIVE">Activate</option>}<option value="TERMINATED">Terminate employment</option></select></label></div>}
        {allowManage&&action==="assign"&&<form className="admin-form" onSubmit={e=>{e.preventDefault();const form=e.currentTarget,d=new FormData(form);if(!jobs?.some(j=>j.id===d.get("jobDescriptionId")))return;void save("/api/personnel/assignments",{employeeId:selected,jobDescriptionId:d.get("jobDescriptionId"),assignedAt:d.get("assignedAt"),isPrimary:d.get("isPrimary")==="on"},"Job assignment created with audit evidence.",form);}}>
          <label>Job description<select name="jobDescriptionId" defaultValue="" required disabled={blocked||!jobs?.length}><option value="" disabled>Select job</option>{jobs?.map(j=><option key={j.id} value={j.id}>{j.code} · {j.title}</option>)}</select></label>{optionError&&<p role="alert">{optionError}</p>}{jobs?.length===0&&<p>Create an active job description first.</p>}
          <label>Assigned date<input type="date" name="assignedAt" required disabled={blocked}/></label><label><input type="checkbox" name="isPrimary" disabled={blocked}/> Primary assignment</label><button type="submit" disabled={blocked||!jobs?.length}>Create job assignment</button><button type="button" disabled={pending} onClick={()=>setAction("")}>Cancel</button>
        </form>}
        {allowManage&&action&&action!=="assign"&&<form key={action+endingId} className="admin-form" onSubmit={e=>{e.preventDefault();const d=new FormData(e.currentTarget),reason=String(d.get("reason")??"").trim(),effectiveDate=String(d.get("effectiveDate")??"")||null;if(!reason)return;if(action==="end"){if(!ending)return;void save("/api/personnel/assignments",{operation:"END",assignmentId:ending.id,endedAt:effectiveDate,reason},"Job assignment ended.");}else{void save("/api/personnel",{operation:"SET_STATUS",employeeId:selected,targetStatus:action,effectiveDate,reason},"Employee status updated with audit evidence.");}}}>
          {action==="end"&&ending&&<strong>End {ending.jobCode} · {ending.jobTitle}</strong>}
          {(action==="end"||action==="TERMINATED")&&<label>{action==="end"?"End date":"Termination date"}<input type="date" name="effectiveDate" min={ending?.assignedAt??(action==="TERMINATED"?person.employee.hireDate??undefined:undefined)} required disabled={blocked}/></label>}
          <label>Reason<textarea name="reason" maxLength={1000} rows={2} required disabled={blocked}/></label><button type="submit" disabled={blocked||(action==="end"&&!ending)}>Save change</button><button type="button" disabled={pending} onClick={()=>{setAction("");setEndingId("");}}>Cancel</button>
        </form>}
        <div className="section-heading"><div><h3>Job assignment history</h3><p>{person.employee.activeAssignmentCount} active · {person.historyCount} total</p></div><label>Show<select value={view} disabled={pending} onChange={e=>{setView(e.target.value as "ACTIVE"|"ALL");setHistoryPage(1);setAction("");setEndingId("");}}><option value="ACTIVE">Active assignments</option><option value="ALL">All assignment history</option></select></label></div>
        <div className="table-wrap"><table><thead><tr><th>Job</th><th>Assigned</th><th>Ended</th><th>Primary</th>{allowManage&&<th>Action</th>}</tr></thead><tbody>{person.rows.map(r=><tr key={r.id}><th scope="row">{r.jobCode} · {r.jobTitle}</th><td>{dateLabel(r.assignedAt)}</td><td>{dateLabel(r.endedAt)}</td><td>{r.isPrimary?"Yes":"No"}</td>{allowManage&&<td>{!r.endedAt&&<button type="button" disabled={blocked} onClick={()=>{setEndingId(r.id);setAction("end");}}>End assignment</button>}</td>}</tr>)}{!person.rows.length&&<tr><td colSpan={allowManage?5:4}>No assignments in this view.</td></tr>}</tbody></table></div>
        {paging(historyPage,person.total,n=>{setHistoryPage(n);setAction("");setEndingId("");})}
      </>}
    </div>}
    {section==="employee"&&canManage&&<form className="admin-form" onSubmit={e=>{e.preventDefault();const form=e.currentTarget,d=new FormData(form);void save("/api/personnel",{employeeNumber:d.get("employeeNumber"),firstName:d.get("firstName"),lastName:d.get("lastName"),hireDate:d.get("hireDate")||null},"Employee created with audit evidence.",form);}}><h3>Add employee</h3><label>Employee number<input name="employeeNumber" maxLength={80} required disabled={blocked}/></label><label>First name<input name="firstName" maxLength={120} required disabled={blocked}/></label><label>Last name<input name="lastName" maxLength={120} required disabled={blocked}/></label><label>Hire date<input name="hireDate" type="date" disabled={blocked}/></label><button type="submit" disabled={blocked}>Create employee</button></form>}
    {section==="jobs"&&canManage&&<form className="admin-form" onSubmit={e=>{e.preventDefault();const form=e.currentTarget,d=new FormData(form);void save("/api/personnel/jobs",{code:d.get("code"),title:d.get("title"),summary:d.get("summary")||null},"Job description created with audit evidence.",form);}}><h3>Job descriptions</h3><label>Job code<input name="code" maxLength={40} required disabled={blocked}/></label><label>Job title<input name="title" maxLength={200} required disabled={blocked}/></label><label>Summary<textarea name="summary" maxLength={2000} disabled={blocked}/></label><button type="submit" disabled={blocked}>Create job description</button></form>}
  </section>;
}
