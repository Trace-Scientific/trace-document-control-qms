"use client";

import {useEffect,useRef,useState} from "react";

export type AttachmentDraft={id:string;documentNumber:string;title:string;revisionLabel:string;status:"DRAFT";lockVersion:number};
type Page={items:AttachmentDraft[];nextCursor:string|null};

export function parseAttachmentDraftPage(value:unknown):Page{
  if(!value||typeof value!=="object")throw Error("Draft selection response unavailable.");
  const data=value as Partial<Page>;
  if(!Array.isArray(data.items)||data.items.length>25||!(data.nextCursor===null||typeof data.nextCursor==="string")||
     data.items.some(row=>!row||row.status!=="DRAFT"||typeof row.id!=="string"||typeof row.documentNumber!=="string"||
       typeof row.title!=="string"||typeof row.revisionLabel!=="string"||!Number.isSafeInteger(row.lockVersion)||row.lockVersion<0)||new Set(data.items.map(row=>row.id)).size!==data.items.length)
    throw Error("Draft selection response unavailable.");
  return {items:data.items,nextCursor:data.nextCursor};
}

export function DraftAttachmentPicker({fileName,busy,onAttach,onCancel}:{fileName:string;busy:boolean;
  onAttach:(versionId:string,expectedLockVersion:number)=>Promise<boolean>;onCancel:()=>void}){
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{heading.current?.focus();},[]);
  const [draft,setDraft]=useState(""),[search,setSearch]=useState(""),[cursor,setCursor]=useState<string|null>(null),
    [history,setHistory]=useState<Array<string|null>>([]),[refresh,setRefresh]=useState(0);
  const [result,setResult]=useState<{key:string;page:Page}|null>(null),[failure,setFailure]=useState<{key:string;message:string}|null>(null);
  const [chosen,setChosen]=useState<{key:string;id:string}|null>(null);
  const params=new URLSearchParams({status:"DRAFT",attachment:"unbound",limit:"25",...(search?{query:search}:{}),...(cursor?{cursor}:{})}).toString();
  const key=params+":"+refresh,page=result?.key===key?result.page:null,error=failure?.key===key?failure.message:"";
  const selected=page?.items.find(row=>chosen?.key===key&&chosen.id===row.id);
  const edited=draft.trim()!==search;
  useEffect(()=>{
    const controller=new AbortController();
    void fetch("/api/documents?"+params,{cache:"no-store",credentials:"same-origin",signal:controller.signal})
      .then(async response=>{
        const body=await response.json().catch(()=>null);
        if(!response.ok)throw Error(body?.error??"Draft documents could not be loaded.");
        const page=parseAttachmentDraftPage(body?.data);
        if(!controller.signal.aborted){setResult({key,page});setFailure(null);}
      }).catch(problem=>{if(!controller.signal.aborted){setResult(null);setFailure({key,message:problem instanceof Error?problem.message:"Draft documents could not be loaded."});}});
    return()=>controller.abort();
  },[key,params]);
  function resetSearch(value:string){setSearch(value);setCursor(null);setHistory([]);setChosen(null);}
  return <section className="attachment-draft-picker" aria-label="Choose exact draft for controlled file">
    <h3 ref={heading} tabIndex={-1}>Attach {fileName}</h3>
    <p>Find an unbound draft revision. Its current status and attachment will be checked again before saving.</p>
    <form className="admin-form" onSubmit={event=>{event.preventDefault();resetSearch(draft.trim());}}>
      <label>Search drafts<input type="search" value={draft} maxLength={100} disabled={busy}
        placeholder="Document title or number" onChange={event=>{setDraft(event.target.value);setChosen(null);}}/></label>
      <button type="submit" disabled={busy}>Search</button>
      <button type="button" disabled={busy} onClick={()=>{setDraft("");resetSearch("");}}>Clear search</button>
    </form>
    {edited&&<p role="status">Apply the search before choosing a draft.</p>}
    {error?<p role="alert">{error}</p>:!page?<p role="status">Loading eligible drafts…</p>:<>
      <p role="status">Page {history.length+1} · {page.items.length} eligible draft revisions</p>
      {page.items.length?<fieldset><legend>Select the exact revision</legend>
        {page.items.map(row=><label key={row.id}>
          <input type="radio" name="attachment-target" value={row.id} disabled={busy||edited}
            checked={selected?.id===row.id} onChange={()=>setChosen({key,id:row.id})}/>
          <span><strong>{row.documentNumber} · v{row.revisionLabel}</strong><span>{row.title}</span></span>
        </label>)}
      </fieldset>:<p>No unbound drafts match. Clear the search or create a draft first.</p>}
      <nav className="module-action-row" aria-label="Eligible draft pages">
        <button type="button" disabled={busy||edited||!history.length} onClick={()=>{setChosen(null);setCursor(history.at(-1)??null);setHistory(history.slice(0,-1));}}>Previous</button>
        <button type="button" disabled={busy||edited||!page.nextCursor} onClick={()=>{setChosen(null);setHistory([...history,cursor]);setCursor(page.nextCursor);}}>Next</button>
      </nav>
    </>}
    <div className="module-action-row">
      <button type="button" disabled={busy} onClick={()=>{setChosen(null);setRefresh(r=>r+1);}}>Refresh eligible drafts</button>
      <button type="button" disabled={busy} onClick={onCancel}>Cancel selection</button>
      {selected&&!edited&&<button type="button" className="primary-button" disabled={busy}
        onClick={async()=>{if(!await onAttach(selected.id,selected.lockVersion)){setChosen(null);setRefresh(r=>r+1);}}}>
        {busy?"Attaching…":`Attach to ${selected.documentNumber} v${selected.revisionLabel}`}
      </button>}
    </div>
  </section>;
}
