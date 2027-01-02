"use client";

import {useEffect,useRef,useState,type FormEvent} from "react";
import {submitWorkspaceChange} from "@/lib/workspace-submission";
import {recordRegisterFilters,recordQuery,recordLastPage,recordTypeOptions,verifyRecordPage,verifyRecordDownload,type RecordFilters,type RecordPage,type RecordTypeOption,type RecordCapabilities} from "@/lib/records/register-scope";
import {downloadCommercialCsvFile} from "@/lib/platform/commercial-csv";
import {RecordRetentionPanel,retentionLabels,retentionBlock} from "./record-retention-panel";
import {GovernedEvidenceFilePicker} from "./governed-evidence-file-picker";

const empty=recordRegisterFilters.parse({});
const date=(value:string|null)=>value?new Date(value).toLocaleString(undefined,{timeZone:"UTC"})+" UTC":"—";
type Section="library"|"detail"|"create"|"types";
type Feedback={saving:string;success:string;failure:string};

export function RecordManagementWorkspace({canCreate,canArchive,canExport,canConfigureTypes,canManageRetention=false,initialRecordId}:Omit<RecordCapabilities,"canManageRetention">&{canManageRetention?:boolean;initialRecordId?:string}){
  const initial=recordRegisterFilters.safeParse({recordId:initialRecordId});
  const [section,setSection]=useState<Section>(initialRecordId?"detail":"library");
  const [selected,setSelected]=useState(initial.success?initial.data.recordId??"":"");
  const [draft,setDraft]=useState<RecordFilters>(empty),[applied,setApplied]=useState<RecordFilters>(empty),[page,setPage]=useState(1);
  const [revision,setRevision]=useState(0),[typeRevision,setTypeRevision]=useState(0);
  const [result,setResult]=useState<{key:string;value:RecordPage}|null>(null),[loadError,setLoadError]=useState<{key:string;message:string}|null>(null);
  const [typesResult,setTypesResult]=useState<{revision:number;value:RecordTypeOption[]}|null>(null),[typesError,setTypesError]=useState<number|null>(null);
  const [notice,setNotice]=useState(""),[error,setError]=useState(""),[pending,setPending]=useState(""),[unconfirmed,setUnconfirmed]=useState(false);
  const [action,setAction]=useState<""|"archive"|"file"|"csv">(""),[pickerVersion,setPickerVersion]=useState(0),[attachmentPending,setAttachmentPending]=useState(false);
  const operation=useRef(false),heading=useRef<HTMLHeadingElement>(null);
  const busy=Boolean(pending),registerNeeded=section==="library"||(section==="detail"&&Boolean(selected)),typesNeeded=section==="library"||section==="create";
  const filters=section==="detail"?{...empty,recordId:selected||undefined}:applied;
  const currentPage=section==="detail"?1:page;
  const query=recordQuery(filters,currentPage);
  const key=JSON.stringify([section,query,revision,canCreate,canArchive,canExport,canConfigureTypes,canManageRetention]);
  const data=registerNeeded&&result?.key===key?result.value:null;
  const failed=registerNeeded&&loadError?.key===key?loadError.message:"";
  const loading=registerNeeded&&!data&&!failed;
  const types=typesResult?.revision===typeRevision?typesResult.value:null;
  const activeTypes=types?.filter(t=>t.active)??[];
  const caps=data?.capabilities;
  const disabled=busy||unconfirmed;
  const row=section==="detail"?data?.rows[0]:undefined;
  const filtersEdited=JSON.stringify(draft)!==JSON.stringify(applied);
  const allowArchive=Boolean(row&&canArchive&&caps?.canArchive&&row.status==="ACTIVE"&&!retentionBlock(row.retentionState));
  const allowFile=Boolean(row?.fileAvailable&&canExport&&caps?.canExport);
  const allowCsv=Boolean(data&&canExport&&caps?.canExport&&(section!=="library"||!filtersEdited));

  useEffect(()=>{
    if(!registerNeeded)return;
    const controller=new AbortController();
    void fetch("/api/records/register?"+query,{credentials:"same-origin",cache:"no-store",signal:controller.signal}).then(async response=>{
      if(!response.ok)throw Error(response.status===403?"Record access denied.":"Record register unavailable.");
      const value=verifyRecordPage((await response.json()).data,recordRegisterFilters.parse(Object.fromEntries(Array.from(new URLSearchParams(query).entries()).filter(([name])=>name!=="page"))),currentPage,{canCreate,canArchive,canExport,canConfigureTypes,canManageRetention});
      if(controller.signal.aborted)return;
      if(section==="library"&&currentPage>recordLastPage(value.total)){setPage(recordLastPage(value.total));return;}
      setResult({key,value});
    }).catch(problem=>{if(!controller.signal.aborted)setLoadError({key,message:problem instanceof Error?problem.message:"Record register unavailable."});});
    return()=>controller.abort();
  },[registerNeeded,query,key,currentPage,section,canCreate,canArchive,canExport,canConfigureTypes,canManageRetention]);

  useEffect(()=>{
    if(!typesNeeded||typesResult?.revision===typeRevision||typesError===typeRevision)return;
    const controller=new AbortController();
    void fetch("/api/records/register?typeOptions=1",{credentials:"same-origin",cache:"no-store",signal:controller.signal}).then(async response=>{
      if(!response.ok)throw Error("Record types unavailable");
      const value=recordTypeOptions.parse((await response.json()).data);
      if(!controller.signal.aborted)setTypesResult({revision:typeRevision,value});
    }).catch(()=>{if(!controller.signal.aborted)setTypesError(typeRevision);});
    return()=>controller.abort();
  },[typesNeeded,typeRevision,typesResult,typesError]);

  useEffect(()=>{heading.current?.focus();},[section,selected]);
  function navigate(next:Section){setAttachmentPending(false);setSection(next);setAction("");setError("");setNotice("");setRevision(r=>r+1);}
  function openRecord(id:string){setSelected(id);navigate("detail");}
  function refresh(){setRevision(r=>r+1);setAction("");setError("");}
  function applyFilters(next:RecordFilters){
    const parsed=recordRegisterFilters.safeParse(next);
    if(!parsed.success){setError("Enter valid filters and a UTC date range in chronological order.");return;}
    setDraft(parsed.data);setApplied(parsed.data);setPage(1);refresh();
  }

  async function save(path:string,input:object,feedback:Feedback,after?:(id:string)=>void,expectedId?:string){
    if(disabled||operation.current)return false;
    operation.current=true;setPending(feedback.saving);setNotice("");setError("");
    try{
      const response=await submitWorkspaceChange(path,input,feedback.failure);
      if(response.status==="rejected"){setError(response.message);return false;}
      if(response.status==="unconfirmed"||!recordRegisterFilters.safeParse({recordId:response.id}).success||Boolean(expectedId&&response.id.toLowerCase()!==expectedId)){
        setUnconfirmed(true);setError("The change could not be confirmed. Reload and check the record before retrying.");return false;
      }
      after?.(response.id.toLowerCase());refresh();setNotice(feedback.success);return true;
    }finally{operation.current=false;setPending("");}
  }
  async function createType(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!canConfigureTypes||disabled)return;
    const form=event.currentTarget,d=new FormData(form);
    await save("/api/records/types",{code:String(d.get("code")),name:String(d.get("name")),description:String(d.get("description"))||null},
      {saving:"Creating record type…",success:"Record type created with audit evidence.",failure:"Record type could not be created."},()=>{form.reset();setTypeRevision(r=>r+1);});
  }
  async function createRecord(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!canCreate||disabled||attachmentPending||!types)return;
    const form=event.currentTarget,d=new FormData(form),typeId=String(d.get("recordTypeId")),occurred=String(d.get("occurredAt")??""),at=occurred?new Date(occurred):null;
    if(!activeTypes.some(t=>t.id===typeId)||at&&Number.isNaN(at.getTime())){setError("Select an active type and valid occurrence date.");return;}
    await save("/api/records",{recordTypeId:typeId,recordNumber:String(d.get("recordNumber")),title:String(d.get("title")),occurredAt:at?.toISOString()??null,fileId:String(d.get("fileId")??"")||null},
      {saving:"Creating regulated record…",success:"Record created with audit evidence.",failure:"Record could not be created."},id=>{form.reset();setPickerVersion(v=>v+1);openRecord(id);});
  }
  async function download(kind:"file"|"csv",reason:string){
    if(disabled||operation.current||!data||!(kind==="file"?allowFile:allowCsv))return;
    operation.current=true;setPending("Preparing audited, verified download…");setError("");setNotice("");
    try{
      const res=await fetch(kind==="file"?"/api/records/"+row?.id+"/export":"/api/records/register",{method:"POST",credentials:"same-origin",headers:{"content-type":"application/json"},body:JSON.stringify(kind==="file"?{reason}:{...filters,reason})});
      if(!res.ok){const body=await res.json().catch(()=>null);setError(typeof body?.error==="string"?body.error:"Record export unavailable.");return;}
      const verified=await verifyRecordDownload(res,kind==="file"?{kind,recordId:row!.id}:{kind,filters});
      downloadCommercialCsvFile(verified.filename,verified.blob);
      setAction("");setNotice("Verified download sent to your browser; export recorded in audit history.");
    }catch{setUnconfirmed(true);setError("The download could not be verified. No unverified bytes were intentionally downloaded. Check browser downloads and audit history before retrying.");}
    finally{operation.current=false;setPending("");}
  }
  async function submitAction(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const reason=String(new FormData(event.currentTarget).get("reason")??"").trim();
    if(disabled||!reason){if(!reason)setError("Enter an audit reason.");return;}
    if(action==="csv"||action==="file"){await download(action,reason);return;}
    if(action==="archive"&&row?.id===selected&&allowArchive){
      await save("/api/records",{operation:"ARCHIVE",recordId:row.id,reason},{saving:"Archiving regulated record…",success:"Record archived with retention and audit evidence.",failure:"Record could not be archived."},undefined,row.id);
    }
  }
  const setFilter=<K extends keyof RecordFilters>(k:K,v:RecordFilters[K])=>setDraft(d=>({...d,[k]:v}));
  const sections=[{id:"library",label:"Record library",visible:true},{id:"create",label:"Create record",visible:canCreate},{id:"types",label:"Record types",visible:canConfigureTypes}] as const;
  return <section className="workspace-section" aria-labelledby="record-management-heading">
    <div className="section-heading"><h2 id="record-management-heading">Record management</h2></div>
    <nav className="module-subnav" aria-label="Record management sections">{sections.filter(s=>s.visible).map(s=><button key={s.id} type="button" className={section===s.id||section==="detail"&&s.id==="library"?"active":""} disabled={busy||unconfirmed} onClick={()=>navigate(s.id)}><strong>{s.label}</strong></button>)}</nav>
    <p role="status">{pending|| (loading?"Loading regulated records…":notice)}</p>
    {error&&<p role="alert">{error}</p>}
    {unconfirmed&&<button type="button" onClick={()=>window.location.reload()}>Reload and verify record state</button>}
    {failed&&<div><p role="alert">{failed}</p><button disabled={disabled} type="button" onClick={refresh}>Retry loading records</button></div>}
    {typesNeeded&&typesError===typeRevision&&<div><p role="alert">Record type choices unavailable. Existing records can still be viewed.</p><button disabled={disabled} type="button" onClick={()=>setTypeRevision(v=>v+1)}>Retry record types</button></div>}

    {section==="library"&&<div className="module-section-stack">
      <h3 ref={heading} tabIndex={-1}>Record library</h3>
      <form className="admin-form" onSubmit={e=>{e.preventDefault();applyFilters(draft);}}>
        <label>Search records<input type="search" maxLength={200} value={draft.query} disabled={disabled} onChange={e=>setFilter("query",e.target.value)} placeholder="Number, title, or type"/></label>
        <label>Record status<select value={draft.status} disabled={disabled} onChange={e=>setFilter("status",e.target.value as RecordFilters["status"])}><option value="ALL">All statuses</option><option value="ACTIVE">Active</option><option value="ARCHIVED">Archived</option></select></label>
        <label>Retention observation<select value={draft.retention} disabled={disabled} onChange={e=>setFilter("retention",e.target.value as RecordFilters["retention"])}><option value="ALL">All retention states</option>{Object.entries(retentionLabels).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label>
        <label>Record type<select value={draft.recordTypeId??""} disabled={disabled||!types} onChange={e=>setFilter("recordTypeId",e.target.value||undefined)}><option value="">{types?"All types":"Loading record types…"}</option>{types?.map(t=><option key={t.id} value={t.id}>{t.code} · {t.name}</option>)}</select></label>
        <label>Occurred from (UTC)<input type="date" value={draft.start??""} max={draft.end} disabled={disabled} onChange={e=>setFilter("start",e.target.value||undefined)}/></label>
        <label>Occurred through (UTC)<input type="date" value={draft.end??""} min={draft.start} disabled={disabled} onChange={e=>setFilter("end",e.target.value||undefined)}/></label>
        <button type="submit" disabled={disabled}>Apply filters</button><button type="button" disabled={disabled} onClick={()=>applyFilters(empty)}>Clear filters</button>
      </form>
      {data&&<><p role="status">{data.total} matching records · Page {page} of {recordLastPage(data.total)}{filtersEdited?" · Apply edited filters before exporting.":""}</p>
      <p>Retention observed {date(data.observedAt)}. The server rechecks holds and policies before any change.</p>
      {canExport&&caps?.canExport&&<button type="button" disabled={disabled||!allowCsv} onClick={()=>setAction(action==="csv"?"":"csv")}>{action==="csv"?"Cancel register export":"Export matching register CSV"}</button>}
      {action==="csv"&&allowCsv&&<form className="admin-form" onSubmit={submitAction}><p>Download matching record metadata, not files. Export is audited.</p><label>Audit reason<textarea required name="reason" maxLength={500} disabled={disabled}/></label><button disabled={disabled}>Download register CSV</button></form>}
      <div className="table-wrap"><table><thead><tr><th>Record</th><th>Type</th><th>Status</th><th>Retention</th><th>Occurred (UTC)</th><th>File</th><th>Action</th></tr></thead><tbody>
        {data.rows.map(r=><tr key={r.id}><th scope="row">{r.recordNumber}<div>{r.title}</div></th><td>{r.typeCode} · {r.typeName}</td><td>{r.status==="ACTIVE"?"Active":"Archived"}</td><td><strong>{retentionLabels[r.retentionState]}</strong><div>{r.activeHoldCount} hold(s) · {r.retentionPolicyCount} policy/policies</div></td><td>{date(r.occurredAt)}</td><td>{r.fileAvailable?"Available":r.hasFile?"Linked, unavailable":"No file"}</td><td><button type="button" disabled={disabled} aria-label={"Open record "+r.recordNumber} onClick={()=>openRecord(r.id)}>Open record</button></td></tr>)}
        {!data.rows.length&&<tr><td colSpan={7}>No regulated records match the applied filters.</td></tr>}
      </tbody></table></div><div className="module-action-row"><button type="button" disabled={disabled||page<=1} onClick={()=>{setPage(p=>p-1);setAction("");}}>Previous page</button><button type="button" disabled={disabled||!data.hasMore||page>=recordLastPage(data.total)} onClick={()=>{setPage(p=>p+1);setAction("");}}>Next page</button><button type="button" disabled={disabled} onClick={refresh}>Refresh register</button></div></>}
    </div>}

    {section==="detail"&&<div className="module-section-stack">
      <div className="section-heading"><h3 ref={heading} tabIndex={-1}>Quality record</h3><button type="button" disabled={busy||unconfirmed} onClick={()=>navigate("library")}>Back to library</button></div>
      {!selected||data&&!row?<p role="status">The linked record is unavailable in this workspace.</p>:null}
      {row&&<><h4>{row.recordNumber} · {row.title}</h4><dl><dt>Record type</dt><dd>{row.typeCode} · {row.typeName}</dd><dt>Status</dt><dd>{row.status==="ACTIVE"?"Active":"Archived"}</dd><dt>Occurred</dt><dd>{date(row.occurredAt)}</dd><dt>Created</dt><dd>{date(row.createdAt)}</dd><dt>File</dt><dd>{row.fileAvailable?"Available":row.hasFile?"Linked, unavailable":"No file"}</dd><dt>Retention</dt><dd><strong>{retentionLabels[row.retentionState]}</strong> · {row.activeHoldCount} hold(s) · {row.retentionPolicyCount} policy/policies</dd><dt>Policy date</dt><dd>{date(row.retentionEligibleAt)}</dd></dl>
      <p>Observed {date(data!.observedAt)}. A policy date does not authorize disposal.</p>
      <div className="module-action-row"><button type="button" disabled={disabled} onClick={refresh}>Refresh record</button>{allowArchive&&<button type="button" disabled={disabled} onClick={()=>setAction("archive")}>Archive record</button>}{allowFile&&<button type="button" disabled={disabled} onClick={()=>setAction("file")}>Export exact file</button>}{allowCsv&&<button type="button" disabled={disabled} onClick={()=>setAction("csv")}>Export record metadata</button>}</div>
      {((action==="archive"&&allowArchive)||(action==="file"&&allowFile)||(action==="csv"&&allowCsv))&&<form key={action} className="admin-form" onSubmit={submitAction}><p>{action==="archive"?"Archive this exact record. Current legal holds and retention policy are checked again before saving.":action==="file"?"Export the exact linked file, verified against the audit digest.":"Export metadata for this exact record."}</p><label>Audit reason<textarea name="reason" required maxLength={action==="archive"?1000:500} disabled={disabled}/></label><button type="submit" disabled={disabled}>{action==="archive"?"Confirm archive":action==="file"?"Download exact file":"Download record CSV"}</button><button type="button" disabled={disabled} onClick={()=>setAction("")}>Cancel</button></form>}
      {canManageRetention&&caps?.canManageRetention&&<RecordRetentionPanel key={row.id+":"+revision} recordId={row.id} disabled={disabled} onChange={change=>save("/api/records/"+row.id+"/retention",change,{saving:"Saving legal hold change…",success:change.operation==="CREATE_HOLD"?"Legal hold placed with audit evidence.":"Selected legal hold released with audit evidence.",failure:"Legal hold change could not be confirmed."},undefined,change.operation==="RELEASE_HOLD"?change.holdId:undefined)}/>}</>}
    </div>}

    {section==="create"&&canCreate&&<div className="module-section-stack"><h3 ref={heading} tabIndex={-1}>Create record</h3>
      {types&&!activeTypes.length&&<p>Configure an active record type before creating a regulated record.</p>}
      <form className="admin-form" onSubmit={createRecord}><label>Record type<select name="recordTypeId" required defaultValue="" disabled={disabled||!types}><option value="" disabled>Select a record type</option>{activeTypes.map(t=><option key={t.id} value={t.id}>{t.code} · {t.name}</option>)}</select></label>
      <label>Record number<input name="recordNumber" required maxLength={120} disabled={disabled}/></label><label>Title<input name="title" required maxLength={300} disabled={disabled}/></label><label>Occurred at<input name="occurredAt" type="datetime-local" disabled={disabled}/></label>
      <GovernedEvidenceFilePicker key={pickerVersion} domain="records" disabled={disabled||!activeTypes.length} onAttachmentPendingChange={setAttachmentPending}/><button type="submit" disabled={disabled||attachmentPending||!activeTypes.length}>Create regulated record</button></form></div>}
    {section==="types"&&canConfigureTypes&&<div className="module-section-stack"><h3 ref={heading} tabIndex={-1}>Record types</h3><form className="admin-form" onSubmit={createType}><label>Record type code<input name="code" required maxLength={40} disabled={disabled}/></label><label>Record type name<input name="name" required maxLength={200} disabled={disabled}/></label><label>Description<textarea name="description" maxLength={1000} disabled={disabled}/></label><button disabled={disabled}>Create governed record type</button></form></div>}
  </section>;
}
