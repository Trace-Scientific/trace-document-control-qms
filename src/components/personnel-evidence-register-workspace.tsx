"use client";

import {useEffect,useRef,useState,type FormEvent} from "react";
import {GovernedEvidenceFilePicker} from "@/components/governed-evidence-file-picker";
import {submitWorkspaceChange} from "@/lib/workspace-submission";
import {downloadCommercialCsvFile} from "@/lib/platform/commercial-csv";
import {canRenewEvidence,evidenceFilters,evidenceQuery,evidenceLastPage,evidencePageSize,verifyEvidencePage,type EvidenceKind,type EvidenceFilters,type EvidencePage,type EvidenceRow} from "@/lib/personnel/evidence-register-scope";
import {registerFilters,verifyRegister,lastPage,pageSize,type EmployeeRow,type RegisterPage} from "@/lib/personnel/personnel-register-scope";

const endpoint="/api/personnel/evidence-register";
const labelFor=(kind:EvidenceKind)=>kind==="credential"?"Credential":"Qualification";
const dateLabel=(value:string|null)=>value?new Date(value+"T00:00:00Z").toLocaleDateString("en-US",{timeZone:"UTC"}):"—";
async function get(path:string,signal:AbortSignal){
  const res=await fetch(path,{credentials:"same-origin",cache:"no-store",signal});
  if(!res.ok)throw Error(res.status===403?"Personnel access denied.":"Personnel records could not be loaded.");
  return (await res.json()).data as unknown;
}
function Pager({page,total,size,limit,disabled,onChange}:{page:number;total:number;size:number;limit:number;disabled:boolean;onChange:(page:number)=>void}){
  return <div className="section-heading"><span>{total?((page-1)*size+1)+"–"+Math.min(page*size,total):"0"} of {total}</span><div>
    <button type="button" disabled={disabled||page<=1} onClick={()=>onChange(page-1)}>Previous</button> <button type="button" disabled={disabled||page>=limit} onClick={()=>onChange(page+1)}>Next</button>
  </div></div>;
}
function EmployeePicker({selected,onSelect,disabled}:{selected:EmployeeRow|null;onSelect:(row:EmployeeRow|null)=>void;disabled:boolean}){
  const [draft,setDraft]=useState(""),[query,setQuery]=useState(""),[status,setStatus]=useState<"ACTIVE"|"INACTIVE">("ACTIVE"),[page,setPage]=useState(1),[revision,setRevision]=useState(0);
  const [result,setResult]=useState<{key:string;data:RegisterPage}|null>(null),[failure,setFailure]=useState<{key:string;message:string}|null>(null);
  const key=new URLSearchParams({status,query,assignment:"ALL",page:String(page)}).toString()+":"+revision;
  const data=result?.key===key?result.data:null,error=failure?.key===key?failure.message:"";
  useEffect(()=>{
    if(selected)return;
    const req=new AbortController(),q=new URLSearchParams({status,query,assignment:"ALL",page:String(page)}).toString();
    void get("/api/personnel/register?"+q,req.signal).then(value=>{
      const d=verifyRegister(value,registerFilters.parse({status,query}),page,true);
      if(req.signal.aborted)return;if(!d.canManage)throw Error("Personnel management permission is required.");
      if(page>lastPage(d.total)){setPage(lastPage(d.total));return;}
      setResult({key,data:d});setFailure(null);
    }).catch(e=>{if(!req.signal.aborted)setFailure({key,message:e instanceof Error?e.message:"Employees unavailable."});});
    return()=>req.abort();
  },[key,selected,status,query,page]);
  return <div className="module-section-stack">
    {selected?<div className="section-heading"><div><strong>Selected employee</strong><p>{selected.employeeNumber} · {selected.lastName}, {selected.firstName}</p></div><button type="button" disabled={disabled} onClick={()=>{onSelect(null);setRevision(r=>r+1);}}>Change employee</button></div>:<>
      <div className="form-actions"><label>Find eligible employee<input type="search" value={draft} maxLength={200} disabled={disabled} onChange={e=>setDraft(e.target.value)} /></label>
      <label>Employment status<select value={status} disabled={disabled} onChange={e=>{setStatus(e.target.value as "ACTIVE"|"INACTIVE");setPage(1);}}><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option></select></label>
      <button type="button" disabled={disabled} onClick={()=>{setQuery(draft.trim());setPage(1);setRevision(r=>r+1);}}>Find employees</button></div>
      {error?<div role="alert">{error} <button type="button" disabled={disabled} onClick={()=>setRevision(r=>r+1)}>Retry</button></div>:!data?<p role="status">Loading employee choices…</p>:<>
      <div className="table-wrap"><table><thead><tr><th>Employee</th><th>Name</th><th>Choose</th></tr></thead><tbody>
        {data.rows.map(r=><tr key={r.id}><th scope="row">{r.employeeNumber}</th><td>{r.lastName}, {r.firstName}</td><td><button type="button" disabled={disabled} onClick={()=>onSelect(r)}>Select {r.employeeNumber}</button></td></tr>)}
        {!data.rows.length&&<tr><td colSpan={3}>No eligible employees match this search.</td></tr>}
      </tbody></table></div><Pager page={page} total={data.total} size={pageSize} limit={lastPage(data.total)} disabled={disabled} onChange={setPage}/></>}
    </>}
  </div>;
}

export function PersonnelEvidenceRegisterWorkspace({kind,canManage,initialRecordId}:{kind:EvidenceKind;canManage:boolean;initialRecordId?:string}){
  const label=labelFor(kind);
  const [filters,setFilters]=useState<EvidenceFilters>(()=>evidenceFilters.parse({kind})),[draft,setDraft]=useState(""),[focused,setFocused]=useState(initialRecordId?.toLowerCase()??"");
  const [page,setPage]=useState(1),[revision,setRevision]=useState(0),[mode,setMode]=useState<"CREATE"|"RENEW"|"">("");
  const [selected,setSelected]=useState<EmployeeRow|null>(null),[attachmentPending,setAttachmentPending]=useState(false),[pending,setPending]=useState(false),[uncertain,setUncertain]=useState(false);
  const [showExport,setShowExport]=useState(false),[notice,setNotice]=useState(""),[saveError,setSaveError]=useState("");
  const [result,setResult]=useState<{key:string;data:EvidencePage}|null>(null),[failure,setFailure]=useState<{key:string;message:string}|null>(null);
  const saving=useRef(false),renewalDate=useRef<HTMLInputElement>(null);
  const activeFilters=focused?{kind,view:"ALL" as const,query:"",recordId:focused}:filters;
  const requestPage=focused?1:page;
  const query=evidenceQuery(activeFilters,requestPage),key=query+":"+revision+":"+canManage;
  const data=result?.key===key?result.data:null,error=failure?.key===key?failure.message:"";
  const loading=!data&&!error,manageable=canManage&&data?.canManage===true,locked=pending||uncertain||attachmentPending;
  const blocked=locked||loading||Boolean(error)||!manageable;
  const renewing=mode==="RENEW"&&data?.rows.length===1&&data.rows[0].id===focused&&canRenewEvidence(data.rows[0],data.asOf)?data.rows[0]:null;
  useEffect(()=>{
    const req=new AbortController();
    void get(endpoint+"?"+query,req.signal).then(value=>{
      const params=Object.fromEntries(new URLSearchParams(query));delete params.page;
      const d=verifyEvidencePage(value,evidenceFilters.parse(params),requestPage,canManage);
      if(req.signal.aborted)return;
      if(!focused&&requestPage>evidenceLastPage(d.total)){setPage(evidenceLastPage(d.total));return;}
      setResult({key,data:d});setFailure(null);
    }).catch(e=>{if(!req.signal.aborted)setFailure({key,message:e instanceof Error?e.message:"Personnel evidence unavailable."});});
    return()=>req.abort();
  },[query,key,requestPage,canManage,focused]);
  useEffect(()=>{if(renewing)renewalDate.current?.focus();},[renewing]);
  function reload(){if(uncertain){window.location.reload();return;}setRevision(r=>r+1);setFailure(null);}
  function closeForm(){if(locked)return;setMode("");setSelected(null);setAttachmentPending(false);setSaveError("");}
  function focus(id:string,renew=false){if(locked)return;closeForm();setFocused(id);setMode(renew?"RENEW":"");setShowExport(false);setRevision(r=>r+1);}
  function onRegister(){if(locked)return;closeForm();setFocused("");setRevision(r=>r+1);}
  function applyFilters(next:EvidenceFilters){if(locked)return;closeForm();setFilters(evidenceFilters.parse(next));setDraft(next.query);setPage(1);setShowExport(false);setRevision(r=>r+1);}
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(blocked||saving.current||(mode==="RENEW"&&!renewing)||(mode==="CREATE"&&!selected))return;
    const d=new FormData(event.currentTarget),type=String(d.get("type")??""),effectiveAt=String(d.get("effectiveAt")??"")||null;
    const input={employeeId:renewing?.employeeId??selected?.id,renewsId:renewing?.id??null,expiresAt:String(d.get("expiresAt")??"")||null,fileId:String(d.get("fileId")??"")||null,
      ...(kind==="credential"?{credentialType:type,credentialNumber:String(d.get("credentialNumber")??"")||null,issuingAuthority:String(d.get("issuingAuthority")??"")||null,issuedAt:effectiveAt}:
        {qualificationType:type,qualificationScope:String(d.get("qualificationScope")??"")||null,qualifiedAt:effectiveAt})};
    saving.current=true;setPending(true);setNotice("");setSaveError("");
    try{
      const r=await submitWorkspaceChange("/api/personnel/"+kind+"s",input,label+" could not be recorded.");
      if(r.status==="rejected"){setSaveError(r.message);return;}
      if(r.status==="unconfirmed"){setUncertain(true);setSaveError("The save could not be confirmed. Reload and review the evidence before retrying.");return;}
      setNotice(label+(renewing?" renewal":"")+" recorded with audit evidence.");setMode("");setSelected(null);setAttachmentPending(false);setFocused(r.id.toLowerCase());setRevision(n=>n+1);
    }finally{saving.current=false;setPending(false);}
  }
  async function exportCsv(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(blocked||focused||mode||saving.current||draft!==filters.query)return;
    const reason=String(new FormData(event.currentTarget).get("reason")??"").trim();if(!reason)return;
    saving.current=true;setPending(true);setSaveError("");setNotice("");
    try{
      const response=await fetch(endpoint,{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({...filters,reason})});
      if(!response.ok){const body=await response.json().catch(()=>null);throw Error(body?.error||"Evidence export failed.");}
      const blob=await response.blob(),digest=await crypto.subtle.digest("SHA-256",await blob.arrayBuffer());
      const sha=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
      if(!blob.type.startsWith("text/csv")||response.headers.get("X-Content-SHA256")!==sha)throw Error("Evidence export integrity could not be confirmed.");
      downloadCommercialCsvFile("trace-qms-personnel-"+kind+"s.csv",blob);setShowExport(false);setNotice("Filtered evidence register downloaded with audit evidence.");
    }catch(e){setSaveError(e instanceof Error?e.message:"Evidence export failed.");}
    finally{saving.current=false;setPending(false);}
  }
  const formVisible=manageable&&(mode==="CREATE"||!!renewing);
  const employeeLabel=(row:EvidenceRow)=>row.employeeNumber+" · "+row.lastName+", "+row.firstName;
  return <section className="workspace-section" aria-labelledby={"personnel-"+kind+"-heading"}>
    <div className="section-heading"><div><h2 id={"personnel-"+kind+"-heading"}>{kind==="credential"?"Credential and expiration tracking":"Qualification evidence"}</h2>
      <p>{kind==="credential"?"Track licenses, certifications and registrations.":"Record governed qualifications and supporting evidence."} Linked renewals retain prior entries.</p></div>
      <button type="button" disabled={pending||attachmentPending} onClick={reload}>Refresh records</button></div>
    <div role="status">{pending?"Saving or downloading…":loading?"Loading "+kind+" records…":notice}</div>
    {error&&<p role="alert">{error}</p>}{saveError&&<p role="alert">{saveError}</p>}{uncertain&&<p role="alert">Reload and review the affected evidence before making another change.</p>}
    {focused?<div className="form-actions"><button type="button" disabled={locked} onClick={onRegister}>Back to {kind} register</button></div>:<form className="admin-form" onSubmit={e=>{e.preventDefault();applyFilters({...filters,query:draft.trim()});}}>
      <label>Search {kind}s<input type="search" maxLength={200} value={draft} disabled={locked} onChange={e=>setDraft(e.target.value)} placeholder="Employee number, name, or evidence type"/></label>
      <label>Records<select value={filters.view} disabled={locked} onChange={e=>applyFilters({...filters,query:draft.trim(),view:e.target.value as EvidenceFilters["view"]})}><option value="CURRENT">Current entries</option><option value="DUE">Active employees · due within 30 days or expired</option><option value="ALL">All history</option></select></label>
      <button type="submit" disabled={locked}>Apply search</button>
      {filters.employeeId&&<button type="button" disabled={locked} onClick={()=>applyFilters({...filters,employeeId:undefined})}>Clear employee filter</button>}
    </form>}
    {data&&<div className="section-heading"><div>{!focused&&<><strong>{data.counts.current} current · {data.counts.due} due or expired · {data.counts.all} historical and current</strong><p>Observed {dateLabel(data.asOf)} (UTC)</p></>}</div>
      {manageable&&!mode&&<div className="form-actions"><button type="button" disabled={blocked} onClick={()=>{setMode("CREATE");setSelected(null);setShowExport(false);}}>Record {kind}</button>
        {!focused&&<button type="button" disabled={blocked||draft!==filters.query} onClick={()=>setShowExport(v=>!v)}>Export filtered register</button>}</div>}</div>}
    {showExport&&manageable&&!focused&&!mode&&<form className="admin-form" onSubmit={exportCsv}><label>Export reason<textarea name="reason" disabled={locked} maxLength={500} required/></label><button type="submit" disabled={blocked||draft!==filters.query}>Download CSV</button></form>}
    {mode==="RENEW"&&data&&!renewing&&<p role="alert">This evidence entry is no longer eligible for renewal. Review the current record.</p>}
    {mode==="RENEW"&&data&&!renewing&&<button type="button" onClick={closeForm} disabled={locked}>Cancel renewal</button>}
    {formVisible&&<div className="module-section-stack"><div className="section-heading"><h3>{renewing?"Renew "+kind:"Record "+kind}</h3><button type="button" disabled={locked} onClick={closeForm}>Cancel</button></div>
      {renewing?<p><strong>{employeeLabel(renewing)} · {renewing.type}</strong> — prior entry remains in history.</p>:<EmployeePicker selected={selected} onSelect={setSelected} disabled={locked}/>}
      {(renewing||selected)&&<form key={renewing?.id??selected?.id} className="admin-form" onSubmit={save}>
        <label>{label} type<input name="type" maxLength={160} defaultValue={renewing?.type??""} readOnly={!!renewing} disabled={blocked} required/></label>
        {kind==="credential"?<><label>Credential number<input name="credentialNumber" maxLength={160} defaultValue={renewing?.credentialNumber??""} disabled={blocked}/></label><label>Issuing authority<input name="issuingAuthority" maxLength={240} defaultValue={renewing?.issuingAuthority??""} readOnly={!!renewing} disabled={blocked}/></label></>:
          <label>Qualification scope<textarea name="qualificationScope" maxLength={500} defaultValue={renewing?.qualificationScope??""} readOnly={!!renewing} disabled={blocked}/></label>}
        <label>{kind==="credential"?"Issue date":"Qualified date"}<input ref={renewalDate} type="date" name="effectiveAt" required={kind==="qualification"||!!renewing} disabled={blocked} max={renewing?data?.asOf:undefined}/></label>
        <label>Expiration date<input type="date" name="expiresAt" required={!!renewing} disabled={blocked}/></label>
        <GovernedEvidenceFilePicker disabled={pending||uncertain||loading||!!error||!manageable} onAttachmentPendingChange={setAttachmentPending}/>
        <button type="submit" disabled={blocked}>{renewing?"Record renewal":"Record "+kind}</button>
      </form>}
    </div>}
    {data&&<><div className="table-wrap"><table><thead><tr><th>Employee</th><th>{label}</th>{kind==="credential"?<><th>Number</th><th>Issuer</th></>:<th>Scope</th>}<th>{kind==="credential"?"Issued":"Qualified"}</th><th>Expires</th><th>Status</th><th>Evidence</th><th>Actions</th></tr></thead><tbody>
      {data.rows.map(row=><tr key={row.id}><th scope="row">{employeeLabel(row)}</th><td>{row.type}</td>{kind==="credential"?<><td>{row.credentialNumber??"—"}</td><td>{row.issuingAuthority??"—"}</td></>:<td>{row.qualificationScope??"—"}</td>}
        <td>{dateLabel(row.effectiveAt)}</td><td>{dateLabel(row.expiresAt)}</td><td>{row.state}</td><td>{row.hasEvidence?"Attached":"—"}</td>
        <td><div className="form-actions">{!focused&&<button type="button" disabled={locked||!!mode} onClick={()=>focus(row.id)}>Open entry</button>}
          {row.successorId&&<button type="button" disabled={locked||!!mode} onClick={()=>focus(row.successorId!)}>View renewal</button>}
          {row.renewsId&&<button type="button" disabled={locked||!!mode} onClick={()=>focus(row.renewsId!)}>Prior entry</button>}
          {manageable&&canRenewEvidence(row,data.asOf)&&<button type="button" disabled={blocked||!!mode} onClick={()=>focus(row.id,true)}>Renew</button>}
          {focused&&<button type="button" disabled={locked||!!mode} onClick={()=>{setFocused("");applyFilters({...filters,employeeId:row.employeeId,query:""});}}>Employee’s entries</button>}
        </div></td></tr>)}
      {!data.rows.length&&<tr><td colSpan={kind==="credential"?9:8}>{focused?"The requested evidence entry is unavailable.":"No "+kind+"s match the applied view."}</td></tr>}
    </tbody></table></div>{!focused&&<Pager page={page} total={data.total} size={evidencePageSize} limit={evidenceLastPage(data.total)} disabled={locked||!!mode} onChange={setPage}/>}</>}
  </section>;
}
