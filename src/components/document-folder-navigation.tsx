"use client";

import {useEffect,useMemo,useRef,useState} from "react";
import {allDocuments,unfiledDocuments,orderedFolders,folderSubtreeCount,hasLaboratoryFolderTemplate,type FolderSelection,type FolderTree} from "@/lib/folders/library-tree";
import {DocumentFolderManager} from "./document-folder-manager";
import {Icon} from "./icon";

export function FolderTreeList({tree,selection,onSelect}:{tree:FolderTree;selection:FolderSelection;onSelect:(folder:FolderSelection)=>void}){
  const folders=orderedFolders(tree.folders);
  function item(entry:FolderSelection,count:number,depth=0,name=entry.label){
    return <button key={entry.id||"all"} type="button" className="folder-nav-item" aria-pressed={selection.id===entry.id}
      title={entry.label} style={{paddingInlineStart:12+Math.min(depth,5)*14}} onClick={()=>onSelect(entry)}>
      <Icon name={entry.id?"folder":"file"}/><span>{name}</span><span className="folder-count" aria-label={count+" document identities"}>{count}</span>
    </button>;
  }
  return <div className="folder-nav-list" aria-label="Document folders">
    {item(allDocuments,tree.totalDocuments)}{item(unfiledDocuments,tree.unfiledDocuments)}
    {folders.map(f=>item({id:f.id,label:f.path},f.documentCount,f.depth,f.name))}
  </div>;
}

export function FolderScopeSelector({tree,selection,includeSubfolders,onChange}:{tree:FolderTree;selection:FolderSelection;includeSubfolders:boolean;onChange:(value:boolean)=>void}){
  const folder=tree.folders.find(folder=>folder.id===selection.id);
  if(!folder)return null;
  const total=folderSubtreeCount(tree.folders,folder.id),count=includeSubfolders?total:folder.documentCount;
  return <div className="folder-scope-selector">
    <label><input type="checkbox" checked={includeSubfolders} onChange={event=>onChange(event.target.checked)}/> Include subfolders</label>
    <p aria-live="polite">{count} document {count===1?"identity":"identities"} in scope{includeSubfolders?" (including subfolders)":""}, before search and status filters.</p>
  </div>;
}

export function DocumentFolderNavigation({organizationId,selection,canManage,revision,onSelect,onChanged,includeSubfolders=false,onIncludeSubfolders}:{organizationId:string;selection:FolderSelection;canManage:boolean;revision:number;onSelect:(folder:FolderSelection)=>void;onChanged:()=>void;includeSubfolders?:boolean;onIncludeSubfolders?:(value:boolean)=>void}){
  const [response,setResponse]=useState<{key:string;tree:FolderTree}|null>(null),[failure,setFailure]=useState<{key:string;error:string}|null>(null);
  const [refresh,setRefresh]=useState(0),[working,setWorking]=useState(false),[notice,setNotice]=useState("");
  const lock=useRef(false),key=organizationId+":"+revision+":"+refresh;
  const tree=response?.key===key?response.tree:null,error=failure?.key===key?failure.error:"";
  const folders=useMemo(()=>orderedFolders(tree?.folders??[]),[tree]);
  useEffect(()=>{
    const controller=new AbortController();
    void fetch("/api/document-folders?view=tree",{cache:"no-store",credentials:"same-origin",signal:controller.signal}).then(async res=>{
      const body=await res.json().catch(()=>null);
      if(!res.ok||!body?.data)throw Error(body?.error??"Unable to load folders.");
      if(!controller.signal.aborted){setResponse({key,tree:body.data});setFailure(null);}
    }).catch(e=>{if(!controller.signal.aborted){setResponse(null);setFailure({key,error:e instanceof Error?e.message:"Unable to load folders."});}});
    return()=>controller.abort();
  },[key]);
  useEffect(()=>{
    if(!tree||!selection.id||selection.id==="unfiled")return;
    const match=folders.find(f=>f.id===selection.id);
    if(!match)onSelect(allDocuments);
    else if(match.path!==selection.label)onSelect({id:match.id,label:match.path});
  },[tree,folders,selection,onSelect]);
  async function setup(){
    if(lock.current||!canManage)return;
    lock.current=true;setWorking(true);setNotice("");
    try{
      const res=await fetch("/api/document-folders",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({operation:"ENSURE_LABORATORY_FOLDERS"})});
      const body=await res.json().catch(()=>null);
      if(!res.ok||!body?.data)throw Error(body?.error??"Folder setup could not be completed.");
      setNotice(body.data.created+" created · "+body.data.reused+" already present. Existing documents were not moved.");onChanged();
    }catch(e){setNotice(e instanceof Error?e.message:"Unable to confirm folder setup. Refresh before retrying.");setRefresh(n=>n+1);}
    finally{lock.current=false;setWorking(false);}
  }
  return <aside className="document-folder-panel" aria-label="Document folder navigator">
    <div className="folder-panel-heading"><div><h2><Icon name="folder"/> Folders</h2><p>Document identities</p></div>
      <button type="button" className="folder-refresh-button" aria-label="Refresh document folders" onClick={onChanged} disabled={working}><Icon name="refresh"/></button></div>
    {error?<p role="alert" className="folder-feedback">{error}</p>:!tree?<p role="status" className="folder-feedback">Loading folders…</p>:<>
      <FolderTreeList tree={tree} selection={selection} onSelect={onSelect}/>
      {!tree.folders.length&&<p className="folder-feedback">{canManage?"No folders yet. Set up a laboratory structure or create custom folders.":"No folders yet. Ask your document administrator to create them."}</p>}
      <p className="folder-count-note">Folder badges count documents directly filed in each folder, not revisions or subfolder totals.</p>
      {onIncludeSubfolders&&<FolderScopeSelector tree={tree} selection={selection} includeSubfolders={includeSubfolders} onChange={onIncludeSubfolders}/>}
    </>}
    {canManage&&<div className="folder-actions">
      <DocumentFolderManager onChanged={onChanged} initialFolderId={selection.id}/>
      {(!tree||!hasLaboratoryFolderTemplate(tree.folders))&&<><button type="button" className="folder-template-button" disabled={working||!tree} onClick={()=>void setup()}><Icon name="plus"/> {working?"Creating folders…":"Add laboratory folders"}</button>
      <p>Creates missing standard folders only.</p></>}
      {notice&&<p role="status" className="folder-feedback">{notice}</p>}
    </div>}
  </aside>;
}
