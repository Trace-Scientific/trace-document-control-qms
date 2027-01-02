"use client";
import {useEffect,useRef,useState} from "react";
import type {ReportHistoryDetail,ReportHistoryPage,ReportHistoryRow} from "@/lib/reporting/report-history";
import type {CurrentSourcePage} from "@/lib/reporting/report-source-follow-up";
import {reportSourceCatalog,statusLabel,type ReportSourceKey} from "@/lib/reporting/report-source-catalog";
import {downloadCommercialCsvFile} from "@/lib/platform/commercial-csv";

type HistoryRow=Omit<ReportHistoryRow,"executedAt"|"finalizedAt">&{executedAt:string;finalizedAt:string|null};
type HistoryPage=Omit<ReportHistoryPage,"rows"|"observedAt">&{rows:HistoryRow[];observedAt:string};
type HistoryDetail=Omit<ReportHistoryDetail,"executedAt"|"finalizedAt">&{executedAt:string;finalizedAt:string|null};
type Definition={id:string;code:string;name:string;sourceKey?:ReportSourceKey};
const endpoint="/api/reporting/history",defaults={definitionId:"",sourceKey:"",state:"ALL",query:"",start:"",end:""};
const time=(value:string)=>value.replace("T"," ").replace(/\.\d+Z$/," UTC");

export function ReportHistoryTable({rows,onSelect}:{rows:HistoryRow[];onSelect:(id:string)=>void}){
  return <div className="table-wrap"><table aria-label="Governed report history">
    <thead><tr><th scope="col">Report</th><th scope="col">Executed (UTC)</th><th scope="col">Result groups</th><th scope="col">Finalization</th><th scope="col">Action</th></tr></thead>
    <tbody>{rows.map(row=><tr key={row.id}><th scope="row">{row.reportCode} · {row.reportName}<div>{reportSourceCatalog[row.sourceKey].label}</div></th><td><time dateTime={row.executedAt}>{time(row.executedAt)}</time></td>
      <td>{row.rowCount}</td><td>{row.finalizedAt?<><strong>Finalized</strong><div><time dateTime={row.finalizedAt}>{time(row.finalizedAt)}</time></div></>:"Not finalized"}</td>
      <td><button type="button" className="link-button" onClick={()=>onSelect(row.id)}>Review stored report</button></td></tr>)}</tbody>
  </table></div>;
}

export function ReportSnapshotTable({detail,onReviewCurrent,busy=false}:{detail:HistoryDetail;onReviewCurrent?:(status:string)=>void;busy?:boolean}){
  if(detail.integrity!=="VERIFIED"||!detail.result)return <p role="alert">The stored report or its finalized copy failed integrity verification. Results are withheld; finalization and export are blocked.</p>;
  return <>
    <p><strong>Snapshot integrity verified.</strong> These are the original stored results, not a recalculation from current records.</p>
    <dl><dt>Source</dt><dd>{reportSourceCatalog[detail.sourceKey].label}</dd>
      <dt>Approved status filter</dt><dd>{detail.parameters?.status?statusLabel(detail.parameters.status):"All statuses"}</dd>
      <dt>Executed (UTC)</dt><dd><time dateTime={detail.executedAt}>{time(detail.executedAt)}</time></dd>
      <dt>Result groups</dt><dd>{detail.rowCount}</dd>
      <dt>Records represented ({reportSourceCatalog[detail.sourceKey].unit})</dt><dd>{detail.representedCount}</dd>
      <dt>Execution result SHA-256</dt><dd><code style={{overflowWrap:"anywhere"}}>{detail.resultSha256}</code></dd>
      {detail.finalizedAt&&<><dt>Finalized (UTC)</dt><dd><time dateTime={detail.finalizedAt}>{time(detail.finalizedAt)}</time></dd>
        <dt>Finalized result SHA-256</dt><dd><code style={{overflowWrap:"anywhere"}}>{detail.finalizedResultSha256}</code></dd></>}
    </dl>
    {detail.result.length?<div className="table-wrap"><table aria-label="Verified stored report results"><thead><tr><th scope="col">Status</th><th scope="col">Count</th>{onReviewCurrent&&<th scope="col">Follow-up</th>}</tr></thead>
      <tbody>{detail.result.map(row=><tr key={row.status}><th scope="row">{statusLabel(row.status)}</th><td>{row.count}</td>{onReviewCurrent&&<td><button type="button" className="link-button" disabled={busy} onClick={()=>onReviewCurrent(row.status)} aria-label={"Review current records: "+statusLabel(row.status)}>Review current records</button></td>}</tr>)}</tbody></table></div>:<p>No records matched the original report filter.</p>}
  </>;
}
type CurrentRecordsPage=Omit<CurrentSourcePage,"observedAt">&{observedAt:string};

export function CurrentSourceRecordsTable({data}:{data:CurrentRecordsPage}){
  return <>
    <p><strong>Current source records — not historical report membership.</strong> The stored report contains counts, not a historic list of record IDs. Records may have changed since it was executed.</p>
    <dl><dt>Source</dt><dd>{reportSourceCatalog[data.sourceKey].label}</dd>
      <dt>Status</dt><dd>{statusLabel(data.status)}</dd>
      <dt>Original stored count</dt><dd>{data.storedCount}</dd>
      <dt>Current matching count</dt><dd>{data.total}</dd>
      <dt>Current observation (UTC)</dt><dd><time dateTime={data.observedAt}>{time(data.observedAt)}</time></dd></dl>
    <p role="status">Page {data.page} of {Math.max(1,Math.ceil(data.total/data.pageSize))}. Each page is a new observation.</p>
    {data.rows.length?<div className="table-wrap"><table aria-label="Current source records"><thead><tr><th scope="col">Record reference</th><th scope="col">Record ID</th><th scope="col">Current status</th><th scope="col">Follow-up</th></tr></thead>
      <tbody>{data.rows.map(row=><tr key={row.id}><th scope="row">{row.reference}</th><td>{row.id===row.reference?"Same as reference":<code style={{overflowWrap:"anywhere"}}>{row.id}</code>}</td><td>{statusLabel(row.status)}</td><td>{row.href?<a href={row.href} target="_blank" rel="noopener noreferrer">Open record (new tab)</a>:"Use the record reference"}</td></tr>)}</tbody></table></div>
      :<p>No current records match this stored status group.</p>}
  </>;
}

function CurrentSourceRecords({detail,status,onReturn}:{detail:HistoryDetail;status:string;onReturn:()=>void}){
  const [page,setPage]=useState(1),[revision,setRevision]=useState(0);
  const [response,setResponse]=useState<{key:string;data:CurrentRecordsPage}|null>(null),[failure,setFailure]=useState<{key:string;message:string}|null>(null);
  const key=page+":"+revision,data=response?.key===key?response.data:null,error=failure?.key===key?failure.message:"";
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{heading.current?.focus();},[]);
  useEffect(()=>{
    const controller=new AbortController();
    const query=new URLSearchParams({status,expectedResultSha256:detail.resultSha256,page:String(page)});
    void fetch(endpoint+"/"+encodeURIComponent(detail.id)+"/source-records?"+query,{cache:"no-store",signal:controller.signal}).then(async res=>{
      const body=await res.json().catch(()=>null);
      if(!res.ok||!body?.data)throw Error(body?.error??"Current records unavailable.");
      if(controller.signal.aborted)return;
      const result=body.data as CurrentRecordsPage;
      if(result.executionId!==detail.id||result.status!==status||result.resultSha256!==detail.resultSha256||result.page!==page)throw Error("Current source selection could not be verified.");
      const last=Math.max(1,Math.ceil(result.total/result.pageSize));
      if(page>last){setPage(last);return;}
      setResponse({key,data:result});setFailure(null);
    }).catch(err=>{if(!controller.signal.aborted){setFailure({key,message:err instanceof Error?err.message:"Current records unavailable."});setResponse(null);}});
    return()=>controller.abort();
  },[detail.id,detail.resultSha256,status,page,key]);
  return <section className="card reporting-history-card" aria-labelledby="current-source-records">
    <div className="module-action-row"><button type="button" onClick={onReturn}>Back to stored report</button>
      <button type="button" disabled={!data&&!error} onClick={()=>{setPage(1);setRevision(n=>n+1);}}>Refresh current records</button></div>
    <h3 id="current-source-records" tabIndex={-1} ref={heading}>{detail.reportCode} · {statusLabel(status)} follow-up</h3>
    {error?<p role="alert">{error}</p>:!data?<p role="status">Loading current source records…</p>:<>
      <CurrentSourceRecordsTable data={data}/>
      <div className="module-action-row"><button type="button" disabled={page===1} onClick={()=>setPage(p=>p-1)}>Previous page</button>
        <button type="button" disabled={!data.hasMore||page>=999999} onClick={()=>setPage(p=>p+1)}>Next page</button></div>
    </>}
  </section>;
}

function SelectedReport({id,canManage,canExport,onReturn,onChanged,workspaceBusy,onBusyChange}:{id:string;canManage:boolean;canExport:boolean;onReturn:()=>void;onChanged:()=>void;workspaceBusy:boolean;onBusyChange:(busy:boolean)=>void}){
  const [revision,setRevision]=useState(0),[snapshot,setSnapshot]=useState<{revision:number;data:HistoryDetail}|null>(null);
  const [failure,setFailure]=useState<{revision:number;message:string}|null>(null),[reason,setReason]=useState(""),[detailBusy,setBusy]=useState(false),[message,setMessage]=useState("");
  const [currentStatus,setCurrentStatus]=useState("");
  const lock=useRef(false),heading=useRef<HTMLHeadingElement>(null),detail=snapshot?.revision===revision?snapshot.data:null,error=failure?.revision===revision?failure.message:"";
  const busy=detailBusy||workspaceBusy;
  useEffect(()=>{if(!currentStatus)heading.current?.focus();},[currentStatus]);
  useEffect(()=>{
    const controller=new AbortController();
    void fetch(endpoint+"/"+encodeURIComponent(id),{cache:"no-store",signal:controller.signal}).then(async res=>{
      const body=await res.json().catch(()=>null);if(!res.ok||!body?.data)throw Error(body?.error??"Report unavailable.");
      if(!controller.signal.aborted){setSnapshot({revision,data:body.data});setFailure(null);}
    }).catch(err=>{if(!controller.signal.aborted){setFailure({revision,message:err instanceof Error?err.message:"Report unavailable."});setSnapshot(null);}});
    return()=>controller.abort();
  },[id,revision]);
  async function finalize(){
    if(lock.current||workspaceBusy||!detail||detail.integrity!=="VERIFIED"||detail.finalizedId||!reason.trim())return;
    lock.current=true;setBusy(true);onBusyChange(true);setMessage("");
    try{
      const response=await fetch(endpoint+"/"+encodeURIComponent(id),{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({expectedResultSha256:detail.resultSha256,reason:reason.trim()})});
      const body=await response.json().catch(()=>null);
      if(!response.ok)throw Error(body?.error??"Unable to finalize report.");
      setReason("");setMessage("Report finalized. The original execution remains immutable.");onChanged();setRevision(n=>n+1);
    }catch(error){setMessage(error instanceof Error?error.message:"Unable to confirm finalization. Refresh the stored report before retrying.");setRevision(n=>n+1);onChanged();}
    finally{lock.current=false;setBusy(false);onBusyChange(false);}
  }
  async function download(){
    if(lock.current||workspaceBusy||!detail?.finalizedId||detail.integrity!=="VERIFIED")return;
    lock.current=true;setBusy(true);onBusyChange(true);setMessage("");
    try{
      const res=await fetch("/api/reporting/finalized?finalizedReportId="+encodeURIComponent(detail.finalizedId),{cache:"no-store"});
      if(!res.ok){const body=await res.json().catch(()=>null);throw Error(body?.error??"Unable to download report.");}
      const digest=res.headers.get("x-content-sha256");
      if(!res.headers.get("content-type")?.startsWith("text/csv")||!digest||!/^[a-f0-9]{64}$/.test(digest))throw Error("Verified CSV receipt unavailable.");
      downloadCommercialCsvFile(detail.reportCode.toLowerCase().replace(/[^a-z0-9_-]+/g,"-")+".csv",await res.blob());
      setMessage("Finalized CSV downloaded and audited. File SHA-256: "+digest);
    }catch(error){setMessage(error instanceof Error?error.message:"Unable to download report.");}
    finally{lock.current=false;setBusy(false);onBusyChange(false);}
  }
  if(currentStatus&&detail?.integrity==="VERIFIED")return <CurrentSourceRecords detail={detail} status={currentStatus} onReturn={()=>{setCurrentStatus("");setRevision(n=>n+1);}}/>;
  return <section className="card reporting-history-card" aria-labelledby="stored-report">
    <div className="module-action-row"><button type="button" disabled={busy} onClick={onReturn}>Back to report history</button>
      <button type="button" disabled={busy||(!detail&&!error)} onClick={()=>{setRevision(n=>n+1);setMessage("");}}>Refresh stored report</button></div>
    <h3 id="stored-report" tabIndex={-1} ref={heading}>{detail?detail.reportCode+" · "+detail.reportName:"Review stored report"}</h3>
    {message&&<p role="status" style={{overflowWrap:"anywhere"}}>{message}</p>}
    {error?<p role="alert">{error}</p>:!detail?<p role="status">Loading stored report…</p>:<>
      <ReportSnapshotTable detail={detail} onReviewCurrent={setCurrentStatus} busy={busy}/>
      {detail.integrity==="VERIFIED"&&canManage&&!detail.finalizedId&&<form className="admin-form" onSubmit={e=>{e.preventDefault();void finalize();}}>
        <label>Finalization reason<textarea required maxLength={500} rows={2} disabled={busy} value={reason} onChange={e=>setReason(e.target.value)}/></label>
        <p>Finalization preserves this exact reviewed snapshot and records the reason. It does not edit the source records.</p>
        <button type="submit" disabled={busy||!reason.trim()}>Finalize reviewed report</button>
      </form>}
      {detail.integrity==="VERIFIED"&&detail.finalizedId&&canExport&&<button type="button" onClick={()=>void download()} disabled={busy}>Download finalized CSV</button>}
    </>}
  </section>;
}

export function GovernedReportHistory({sources,definitions,canManage,canExport,selectedExecutionId,onSelect,refreshRevision,workspaceBusy,onBusyChange}:{
  sources:readonly ReportSourceKey[];definitions:Definition[];canManage:boolean;canExport:boolean;selectedExecutionId:string;onSelect:(id:string)=>void;refreshRevision:number;workspaceBusy:boolean;onBusyChange:(busy:boolean)=>void;
}){
  const [draft,setDraft]=useState(defaults),[applied,setApplied]=useState(defaults),[page,setPage]=useState(1),[revision,setRevision]=useState(0);
  const [response,setResponse]=useState<{key:string;data:HistoryPage}|null>(null),[failure,setFailure]=useState<{key:string;message:string}|null>(null);
  const [filterError,setFilterError]=useState(""),heading=useRef<HTMLHeadingElement>(null),returnFocus=useRef(false);
  const scope=new URLSearchParams({state:applied.state,query:applied.query,...(applied.definitionId?{definitionId:applied.definitionId}:{}),...(applied.sourceKey?{sourceKey:applied.sourceKey}:{}),
    ...(applied.start?{start:applied.start}:{}),...(applied.end?{end:applied.end}:{})}).toString();
  const key=scope+"&page="+page+":"+revision+":"+refreshRevision,data=response?.key===key?response.data:null,error=failure?.key===key?failure.message:"";
  useEffect(()=>{
    if(selectedExecutionId)return;
    const controller=new AbortController();
    void fetch(endpoint+"?"+scope+"&page="+page,{cache:"no-store",signal:controller.signal}).then(async res=>{
      const body=await res.json().catch(()=>null);if(!res.ok||!body?.data)throw Error(body?.error??"Report history unavailable.");
      if(controller.signal.aborted)return;
      const result=body.data as HistoryPage,last=Math.max(1,Math.min(1000000,Math.ceil(result.total/result.pageSize)));
      if(page>last){setPage(last);return;}
      setResponse({key,data:result});setFailure(null);
    }).catch(err=>{if(!controller.signal.aborted){setFailure({key,message:err instanceof Error?err.message:"Report history unavailable."});setResponse(null);}});
    return()=>controller.abort();
  },[key,scope,page,selectedExecutionId]);
  useEffect(()=>{if(!selectedExecutionId&&returnFocus.current){returnFocus.current=false;heading.current?.focus();}},[selectedExecutionId]);
  if(selectedExecutionId)return <SelectedReport key={selectedExecutionId} id={selectedExecutionId} canManage={canManage} canExport={canExport} workspaceBusy={workspaceBusy} onBusyChange={onBusyChange}
    onChanged={()=>setRevision(n=>n+1)} onReturn={()=>{returnFocus.current=true;onSelect("");setRevision(n=>n+1);}}/>;
  return <section className="card reporting-history-card" aria-labelledby="governed-report-history">
    <h3 id="governed-report-history" tabIndex={-1} ref={heading}>Report history</h3>
    <form className="admin-form" onSubmit={e=>{e.preventDefault();if(draft.start&&draft.end&&draft.start>draft.end){setFilterError("Enter a through date on or after the from date.");return;}
      setFilterError("");setApplied({...draft,query:draft.query.trim()});setPage(1);}}>
      <label>Report source<select value={draft.sourceKey} onChange={e=>setDraft({...draft,sourceKey:e.target.value,definitionId:""})}><option value="">All permitted sources</option>
        {sources.map(key=><option key={key} value={key}>{reportSourceCatalog[key].label}</option>)}</select></label>
      <label>Report<select value={draft.definitionId} onChange={e=>setDraft({...draft,definitionId:e.target.value})}><option value="">All report definitions</option>
        {definitions.filter(def=>!draft.sourceKey||def.sourceKey===draft.sourceKey).map(def=> <option key={def.id} value={def.id}>{def.code} · {def.name}</option>)}</select></label>
      <label>Finalization status<select value={draft.state} onChange={e=>setDraft({...draft,state:e.target.value})}>
        <option value="ALL">All statuses</option><option value="UNFINALIZED">Not finalized</option><option value="FINALIZED">Finalized</option></select></label>
      <label>Search reports<input type="search" value={draft.query} maxLength={200} onChange={e=>setDraft({...draft,query:e.target.value})} placeholder="Report code, name, or execution ID"/></label>
      <label>Executed from (UTC)<input type="date" value={draft.start} max={draft.end||"9999-12-31"} onChange={e=>setDraft({...draft,start:e.target.value})}/></label>
      <label>Executed through (UTC)<input type="date" value={draft.end} min={draft.start||"0001-01-01"} max="9999-12-31" onChange={e=>setDraft({...draft,end:e.target.value})}/></label>
      <button type="submit">Apply report filters</button><button type="button" onClick={()=>{setDraft(defaults);setApplied(defaults);setPage(1);setFilterError("");}}>Clear filters</button>
    </form>
    {filterError&&<p role="alert">{filterError}</p>}
    <button type="button" disabled={!data&&!error} onClick={()=>setRevision(n=>n+1)}>Refresh report history</button>
    {error?<p role="alert">{error}</p>:!data?<p role="status">Loading report history…</p>:<>
      <p>Within the selected source, definition, search and date scope: {data.finalizedCount} finalized · {data.unfinalizedCount} not finalized.</p>
      <p>Observed <time dateTime={data.observedAt}>{time(data.observedAt)}</time>.</p>
      <p role="status">{data.total} matching executions · Page {page} of {Math.max(1,Math.ceil(data.total/data.pageSize))}</p>
      {data.rows.length?<ReportHistoryTable rows={data.rows} onSelect={id=>{if(!workspaceBusy)onSelect(id);}}/>:<p>No executions match the applied filters.</p>}
      <div className="module-action-row"><button type="button" disabled={page===1} onClick={()=>setPage(p=>p-1)}>Previous page</button>
        <button type="button" disabled={!data.hasMore||page>=1000000} onClick={()=>setPage(p=>p+1)}>Next page</button></div>
    </>}
  </section>;
}
