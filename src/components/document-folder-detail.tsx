"use client";

import {useEffect,useRef,useState,type FormEvent} from "react";
import type {DocumentPlacementObservation,FolderPlacementInput} from "@/lib/folders/filing";
import {unfiledDocuments,type FolderSelection} from "@/lib/folders/library-tree";
import {Icon} from "./icon";

/** Reject a missing or mismatched observation; never infer Unfiled from an error. */
export function verifyDocumentPlacement(data:unknown,documentId:string):DocumentPlacementObservation{
  const value=data as DocumentPlacementObservation|null;
  if(!value||value.documentId!==documentId||!Array.isArray(value.folders)||
    value.folders.some(f=>!f||typeof f.id!=="string"||!f.id||f.id==="unfiled"||typeof f.label!=="string"||!f.label)||
    new Set(value.folders.map(f=>f.id)).size!==value.folders.length||
    (value.folderId!==null&&!value.folders.some(f=>f.id===value.folderId)))
    throw Error("The current folder could not be verified. Refresh and try again.");
  return value;
}
export function documentPlacementCommand(observation:DocumentPlacementObservation,destination:string,reason:string):FolderPlacementInput|null{
  const target=destination==="unfiled"?null:observation.folders.find(f=>f.id===destination)?.id;
  if(target===undefined||target===observation.folderId||!reason.trim()||reason.trim().length>500)return null;
  return {operation:"PLACE_DOCUMENTS",folderId:target,documents:[{documentId:observation.documentId,expectedFolderId:observation.folderId}],reason:reason.trim()};
}

export function DocumentFolderDetail({organizationId,documentId,revision,canManage,disabled,onChanged,onBrowse}:{
  organizationId:string;documentId:string;revision:number;canManage:boolean;disabled:boolean;
  onChanged:()=>void;onBrowse:(folder:FolderSelection)=>void;
}){
  const [refresh,setRefresh]=useState(0),[observation,setObservation]=useState<{key:string;data:DocumentPlacementObservation}|null>(null);
  const [failure,setFailure]=useState<{key:string;message:string}|null>(null),[editing,setEditing]=useState(false);
  const [destination,setDestination]=useState(""),[reason,setReason]=useState(""),[notice,setNotice]=useState(""),[working,setWorking]=useState(false);
  const busy=useRef(false);
  const key=JSON.stringify([organizationId,documentId,revision,refresh]);
  const data=observation?.key===key?observation.data:null,error=failure?.key===key?failure.message:"";
  const current=data?(data.folderId===null?unfiledDocuments:data.folders.find(f=>f.id===data.folderId)):null;
  const command=data?documentPlacementCommand(data,destination,reason):null;
  useEffect(()=>{
    const controller=new AbortController();
    void fetch("/api/document-folders?"+new URLSearchParams({view:"placement",documentId}),{credentials:"same-origin",cache:"no-store",signal:controller.signal})
      .then(async response=>{
        const body=await response.json().catch(()=>null);
        if(!response.ok)throw Error(body?.error??"Unable to load current folder.");
        const verified=verifyDocumentPlacement(body?.data,documentId);
        if(!controller.signal.aborted){setObservation({key,data:verified});setFailure(null);setEditing(false);setDestination("");setReason("");}
      }).catch(problem=>{if(!controller.signal.aborted)setFailure({key,message:problem instanceof Error?problem.message:"Unable to load current folder."});});
    return()=>controller.abort();
  },[documentId,key]);
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!command||!canManage||disabled||busy.current)return;
    busy.current=true;setWorking(true);setNotice("");
    try{
      const response=await fetch("/api/document-folders",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(command)});
      const body=await response.json().catch(()=>null);
      if(!response.ok||!body?.data||!Number.isInteger(body.data.changed)||!Number.isInteger(body.data.unchanged)||body.data.changed<0||body.data.unchanged<0||body.data.changed+body.data.unchanged!==1)
        throw Error(body?.error??"Filing outcome could not be confirmed. Review the refreshed folder before retrying.");
      setNotice(body.data.changed===1?"Document filed. All revisions remain unchanged.":"Document already filed in the selected folder.");
    }catch(problem){
      setNotice(problem instanceof Error?problem.message:"Filing outcome could not be confirmed. Review the refreshed folder before retrying.");
    }finally{
      // Even on a lost response, never offer resubmission from the old observation.
      setEditing(false);setDestination("");setReason("");setRefresh(n=>n+1);onChanged();busy.current=false;setWorking(false);
    }
  }
  return <section className="document-placement-detail" aria-label="Document folder">
    <div className="module-action-row"><Icon name="folder"/><strong>Current folder</strong>
      {current&&<span>{current.label}</span>}
      {current&&<button type="button" className="secondary-button" disabled={working||disabled} onClick={()=>onBrowse(current)}>Browse folder</button>}
      {current&&canManage&&<button type="button" className="secondary-button" disabled={working||disabled} onClick={()=>{setEditing(value=>!value);setDestination(current.id);setReason("");}}>{editing?"Cancel filing":"Change folder"}</button>}
      <button type="button" className="secondary-button" disabled={working||disabled} onClick={()=>{setEditing(false);setNotice("");setRefresh(n=>n+1);}}>Refresh folder</button>
    </div>
    {error?<p role="alert">{error}</p>:!current?<p role="status">Checking current folder…</p>:null}
    {notice&&<p role="status">{notice}</p>}
    {editing&&current&&data&&canManage&&<form className="approval-box admin-form" onSubmit={save}>
      <p>File the entire document identity, not just this revision. Controlled content and approvals will not change.</p>
      <label>Destination folder<select value={destination} disabled={working||disabled} onChange={event=>setDestination(event.target.value)}>
        <option value="unfiled">Unfiled</option>{data.folders.map(folder=><option key={folder.id} value={folder.id}>{folder.label}</option>)}
      </select></label>
      <label>Reason for filing change<textarea value={reason} maxLength={500} required disabled={working||disabled} onChange={event=>setReason(event.target.value)}/></label>
      <button type="submit" disabled={!command||working||disabled}>{working?"Filing…":"Confirm filing change"}</button>
    </form>}
  </section>;
}
