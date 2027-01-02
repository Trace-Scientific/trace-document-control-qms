"use client";

import {useEffect,useState,type FormEvent} from "react";
import {orderedFolders,type FolderNode} from "@/lib/folders/library-tree";
import type {FolderFilingPage,FolderPlacementInput} from "@/lib/folders/filing";

type Filters={query:string;folderId:string};
const defaults:Filters={query:"",folderId:""};
type Selection={key:string;ids:string[]};

export function DocumentFilingPanel({folders,initialFolderId="",revision,busy,onPlace}:{
  folders:FolderNode[];initialFolderId?:string;revision:number;busy:boolean;
  onPlace:(input:FolderPlacementInput)=>Promise<boolean>;
}){
  const initial={...defaults,folderId:initialFolderId};
  const [draft,setDraft]=useState(initial),[applied,setApplied]=useState(initial),[page,setPage]=useState(1);
  const [refresh,setRefresh]=useState(0),[result,setResult]=useState<{key:string;data:FolderFilingPage}|null>(null);
  const [failure,setFailure]=useState<{key:string;message:string}|null>(null);
  const [selection,setSelection]=useState<Selection|null>(null),[destination,setDestination]=useState("");
  const [reason,setReason]=useState(""),[review,setReview]=useState(false);
  const ordered=orderedFolders(folders),paths=new Map(ordered.map(folder=>[folder.id,folder.path]));
  const query=new URLSearchParams({view:"filing",page:String(page),...(applied.query?{query:applied.query}:{}),...(applied.folderId?{folderId:applied.folderId}:{})}).toString();
  const key=JSON.stringify([query,revision,refresh]);
  const data=result?.key===key?result.data:null,error=failure?.key===key?failure.message:"";
  const selected=data?.rows.filter(row=>selection?.key===key&&selection.ids.includes(row.documentId))??[];
  const edited=draft.query.trim()!==applied.query||draft.folderId!==applied.folderId;
  const targetPath=destination==="unfiled"?"Unfiled":paths.get(destination);
  const changing=selected.filter(row=>row.folderId!==(destination==="unfiled"?null:destination)).length;
  const canReview=Boolean(data&&!busy&&!edited&&selected.length&&targetPath&&changing);
  useEffect(()=>{
    const controller=new AbortController();
    void fetch("/api/document-folders?"+query,{credentials:"same-origin",cache:"no-store",signal:controller.signal}).then(async response=>{
      const body=await response.json().catch(()=>null);
      if(!response.ok||!body?.data)throw Error(body?.error??"Filing register unavailable.");
      const value=body.data as FolderFilingPage;
      if(value.page!==page||value.pageSize!==50||!Array.isArray(value.rows)||!Number.isSafeInteger(value.total)||value.total<0)
        throw Error("Filing register response does not match the applied page.");
      if(controller.signal.aborted)return;
      const last=Math.min(100000,Math.max(1,Math.ceil(value.total/value.pageSize)));
      if(page>last){setPage(last);return;}
      setResult({key,data:value});setFailure(null);
    }).catch(problem=>{if(!controller.signal.aborted){setResult(null);setFailure({key,message:problem instanceof Error?problem.message:"Filing register unavailable."});}});
    return ()=>controller.abort();
  },[query,key,page]);

  function resetSelection(){setSelection(null);setReview(false);setReason("");}
  function goTo(filters:Filters,nextPage:number){resetSelection();setApplied(filters);setPage(nextPage);}
  function toggleDocument(id:string){
    setReview(false);
    setSelection(previous=>{
      const current=previous?.key===key?previous.ids:[];
      return {key,ids:current.includes(id)?current.filter(value=>value!==id):[...current,id]};
    });
  }
  async function confirm(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!review||!canReview||!reason.trim())return;
    const input:FolderPlacementInput={operation:"PLACE_DOCUMENTS",folderId:destination==="unfiled"?null:destination,
      documents:selected.map(row=>({documentId:row.documentId,expectedFolderId:row.folderId})),reason:reason.trim()};
    const saved=await onPlace(input);
    resetSelection();setRefresh(value=>value+1);
    if(saved)setDestination("");
  }
  return <section className="approval-box document-filing-panel" aria-labelledby="filing-register-title">
    <h3 id="filing-register-title">File documents</h3>
    <p>Select document identities on one page and move them together. Their controlled revisions and approval history remain unchanged.</p>
    <form className="admin-form" onSubmit={event=>{event.preventDefault();goTo({...draft,query:draft.query.trim()},1);}}>
      <label>Search documents<input type="search" maxLength={200} placeholder="Document number or title" value={draft.query}
        disabled={busy} onChange={event=>{setDraft({...draft,query:event.target.value});resetSelection();}}/></label>
      <label>Current folder<select value={draft.folderId} disabled={busy} onChange={event=>{setDraft({...draft,folderId:event.target.value});resetSelection();}}>
        <option value="">All documents</option><option value="unfiled">Unfiled</option>
        {draft.folderId&&draft.folderId!=="unfiled"&&!paths.has(draft.folderId)&&<option value={draft.folderId}>Selected folder unavailable</option>}
        {ordered.map(folder=><option value={folder.id} key={folder.id}>{folder.path}</option>)}
      </select></label>
      <button type="submit" disabled={busy}>Apply filters</button>
      <button type="button" disabled={busy} onClick={()=>{setDraft(defaults);goTo(defaults,1);}}>Clear filters</button>
    </form>
    {edited&&<p role="status">Apply the edited filters before selecting documents.</p>}
    {error?<p role="alert" className="detail-error">{error}</p>:!data?<p role="status">Loading filing register…</p>:<>
      <p role="status">{data.total} matching document identities · Page {data.page} of {Math.min(100000,Math.max(1,Math.ceil(data.total/data.pageSize)))}</p>
      {data.rows.length?<div className="table-wrap"><table aria-label="Document filing register">
        <thead><tr><th><label><input type="checkbox" aria-label="Select all documents on this page" checked={selected.length===data.rows.length}
          disabled={busy||edited} onChange={event=>{setReview(false);setSelection({key,ids:event.target.checked?data.rows.map(row=>row.documentId):[]});}}/> Select page</label></th><th>Document</th><th>Current folder</th></tr></thead>
        <tbody>{data.rows.map(row=><tr key={row.documentId}>
          <td><input type="checkbox" checked={selected.some(doc=>doc.documentId===row.documentId)} disabled={busy||edited}
            aria-label={"Select "+row.documentNumber} onChange={()=>toggleDocument(row.documentId)}/></td>
          <th scope="row">{row.documentNumber}<div>{row.title}</div></th>
          <td>{row.folderId?paths.get(row.folderId)??"Folder unavailable":"Unfiled"}</td>
        </tr>)}</tbody>
      </table></div>:<p>No document identities match these filters.</p>}
      <nav className="module-action-row" aria-label="Filing register pages">
        <button type="button" disabled={busy||edited||page<=1} onClick={()=>goTo(applied,page-1)}>Previous</button>
        <button type="button" disabled={busy||edited||!data.hasMore||page>=100000} onClick={()=>goTo(applied,page+1)}>Next</button>
      </nav>
    </>}
    <button type="button" disabled={busy} onClick={()=>{resetSelection();setRefresh(value=>value+1);}}>Refresh filing register</button>
    <p role="status"><strong>{selected.length} selected on this page</strong></p>
    <label>Destination<select value={destination} disabled={busy||!selected.length||edited}
      onChange={event=>{setDestination(event.target.value);setReview(false);}}>
      <option value="">Choose a destination</option><option value="unfiled">Unfiled</option>
      {ordered.map(folder=><option value={folder.id} key={folder.id}>{folder.path}</option>)}
    </select></label>
    {selected.length>0&&targetPath&&!changing&&<p>All selected documents already have this placement.</p>}
    {review&&canReview?<form className="folder-inline-form" onSubmit={confirm}>
      <p><strong>Move {changing} document identities to {targetPath}</strong>{changing!==selected.length?"; other selected identities already have this placement.":"."}</p>
      <ul>{selected.map(row=><li key={row.documentId}>{row.documentNumber} · {row.title}</li>)}</ul>
      <label>Reason for filing change<textarea required maxLength={500} value={reason} disabled={busy} onChange={event=>setReason(event.target.value)} /></label>
      <button className="primary-button" disabled={busy||!reason.trim()} type="submit">Confirm filing</button>
      <button type="button" disabled={busy} onClick={()=>setReview(false)}>Cancel review</button>
    </form>:<button className="primary-button" type="button" disabled={!canReview} onClick={()=>setReview(true)}>Review placement</button>}
  </section>;
}
