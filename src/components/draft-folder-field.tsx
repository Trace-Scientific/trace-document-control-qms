"use client";

import {useEffect,useState} from "react";
import {orderedFolders,unfiledDocuments,type FolderSelection,type FolderTree} from "@/lib/folders/library-tree";

export function DraftFolderField({organizationId,selection,onSelection,onReady,disabled}:{organizationId:string;selection:FolderSelection;
  onSelection:(selection:FolderSelection)=>void;onReady:(ready:boolean)=>void;disabled:boolean}){
  const [revision,setRevision]=useState(0),[result,setResult]=useState<{key:string;tree:FolderTree}|null>(null),[failure,setFailure]=useState<{key:string;message:string}|null>(null);
  const key=organizationId+":"+revision,tree=result?.key===key?result.tree:null,error=failure?.key===key?failure.message:"";
  const folders=orderedFolders(tree?.folders??[]);
  const selected=folders.find(folder=>folder.id===selection.id);
  const unfiled=selection.id==="unfiled"||!selection.id;
  const ready=unfiled||Boolean(selected);
  useEffect(()=>{onReady(ready);},[ready,onReady]);
  useEffect(()=>{
    const controller=new AbortController();
    void fetch("/api/document-folders?view=tree",{cache:"no-store",credentials:"same-origin",signal:controller.signal}).then(async response=>{
      const body=await response.json().catch(()=>null);
      if(!response.ok||!Array.isArray(body?.data?.folders))throw Error(body?.error??"Unable to load document folders.");
      if(!controller.signal.aborted){setResult({key,tree:body.data});setFailure(null);}
    }).catch(problem=>{if(!controller.signal.aborted)setFailure({key,message:problem instanceof Error?problem.message:"Unable to load document folders."});});
    return()=>controller.abort();
  },[key]);
  return <div className="draft-folder-field">
    <label>Folder<select value={unfiled?"unfiled":selection.id} disabled={disabled} onChange={event=>{
      const selected=folders.find(row=>row.id===event.target.value);onSelection(selected?{id:selected.id,label:selected.path}:unfiledDocuments);
    }}>
      <option value="unfiled">Unfiled</option>
      {!unfiled&&!selected&&<option value={selection.id}>{selection.label} (not yet verified)</option>}
      {folders.map(folder=><option key={folder.id} value={folder.id}>{folder.path}</option>)}
    </select></label>
    {error?<p role="alert">{error} <button type="button" disabled={disabled} onClick={()=>{onReady(unfiled);setRevision(r=>r+1);}}>Retry folders</button></p>
      :!tree?<p role="status">Loading available folders…</p>:!ready?<p role="alert">The selected folder is no longer available. Choose another folder or Unfiled.</p>:null}
    <p>The draft and its folder placement are saved together. Filing does not change approval requirements.</p>
  </div>;
}
