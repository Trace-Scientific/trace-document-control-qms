"use client";

import {useEffect,useMemo,useRef,useState,type FormEvent} from "react";
import {orderedFolders,type FolderNode} from "@/lib/folders/library-tree";
import {Icon} from "./icon";

type DocumentRow={documentId:string;documentNumber:string;title:string;folderId:string|null};
type Payload={folders:FolderNode[];documents:DocumentRow[]};

export function DocumentFolderManager({onChanged}:{onChanged:()=>void}){
  const [open,setOpen]=useState(false),[data,setData]=useState<Payload|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const [folderId,setFolderId]=useState(""),[parentId,setParentId]=useState(""),[folderName,setFolderName]=useState("");
  const [docQuery,setDocQuery]=useState(""),[documentId,setDocumentId]=useState(""),[destination,setDestination]=useState("");
  const [confirmDelete,setConfirmDelete]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null),trigger=useRef<HTMLButtonElement>(null),lock=useRef(false);
  const folders=useMemo(()=>orderedFolders(data?.folders??[]),[data]);
  const selected=folders.find(f=>f.id===folderId);
  const selectedDoc=data?.documents.find(d=>d.documentId===documentId);
  const matching=useMemo(()=>data?.documents.filter(d=>(d.documentNumber+" "+d.title).toLowerCase().includes(docQuery.trim().toLowerCase()))??[],[data,docQuery]);

  useEffect(()=>{if(open&&dialog.current&&!dialog.current.open)dialog.current.showModal();},[open]);
  async function load(){
    const response=await fetch("/api/document-folders",{credentials:"same-origin",cache:"no-store"});
    const body=await response.json().catch(()=>null);
    if(!response.ok||!body?.data)throw Error(body?.error??"Unable to load folders.");
    const result=body.data as Payload;setData(result);
    return result;
  }
  async function launch(){
    setOpen(true);setBusy(true);setError("");setNotice("");setData(null);
    setFolderId("");setFolderName("");setParentId("");setDocQuery("");setDocumentId("");setDestination("");setConfirmDelete(false);
    try{await load();}catch(e){setError(e instanceof Error?e.message:"Unable to load folders.");}
    finally{setBusy(false);}
  }
  function close(){if(lock.current)return;dialog.current?.close();setOpen(false);trigger.current?.focus();}
  async function command(payload:unknown,message:string){
    if(lock.current)return null;
    lock.current=true;setBusy(true);setError("");setNotice("");
    try{
      const response=await fetch("/api/document-folders",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});
      const body=await response.json().catch(()=>null);
      if(!response.ok||!body?.data)throw Error(body?.error??"Folder change could not be completed.");
      onChanged();setNotice(message);
      try{const result=await load();return {data:result,response:body.data};}
      catch{setData(null);setError("The change was saved, but folder details could not be refreshed. Reload before making another change.");return null;}
    }catch(e){setError(e instanceof Error?e.message:"Unable to confirm folder change. Refresh before retrying.");return null;}
    finally{lock.current=false;setBusy(false);}
  }
  async function create(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=event.currentTarget;
    const name=String(new FormData(form).get("name")).trim();
    if(!name)return;
    if(await command({operation:"CREATE_FOLDER",parentFolderId:parentId||null,name},"Folder created.")){form.reset();setParentId("");}
  }
  function chooseFolder(id:string){const row=folders.find(f=>f.id===id);setFolderId(id);setFolderName(row?.name??"");setConfirmDelete(false);}
  function chooseDocument(id:string){const row=data?.documents.find(d=>d.documentId===id);setDocumentId(id);setDestination(row?.folderId??"");}
  const folderOptions=(exclude?:string)=>folders.filter(f=>f.id!==exclude).map(f=><option key={f.id} value={f.id}>{f.path}</option>);
  return <>
    <button type="button" className="folder-manage-button" ref={trigger} onClick={()=>void launch()}><Icon name="settings"/> Manage folders</button>
    {open&&<dialog className="modal detail-modal acknowledgment-dialog folder-manager-dialog" ref={dialog} aria-labelledby="folder-manager-title"
      onCancel={e=>{e.preventDefault();if(!busy)close();}}>
      <div className="modal-head"><div><h2 id="folder-manager-title">Manage document folders</h2><p>Organize document identities without changing their controlled revisions.</p></div>
        <button type="button" aria-label="Close document folders" disabled={busy} onClick={close}><Icon name="close"/></button></div>
      <div className="detail-body folder-manager-body">
        {error&&<p role="alert" className="detail-error">{error}</p>}
        {notice&&<p role="status" className="notice">{notice}</p>}
        {busy&&!data?<p role="status">Loading folders…</p>:!data?<button type="button" onClick={()=>void launch()}>Retry loading folders</button>:<>
          <form className="approval-box" onSubmit={create}><h3>Create folder</h3>
            <label>Parent folder<select disabled={busy} value={parentId} onChange={e=>setParentId(e.target.value)}><option value="">Root</option>{folderOptions()}</select></label>
            <label>Folder name<input name="name" required maxLength={120} disabled={busy}/></label>
            <button type="submit" className="primary-button" disabled={busy}>Create folder</button>
          </form>
          <section className="approval-box"><h3>Rename, move or remove a folder</h3>
            <label>Folder<select value={folderId} disabled={busy} onChange={e=>chooseFolder(e.target.value)}><option value="">Choose a folder</option>{folderOptions()}</select></label>
            {selected&&<>
              <form className="folder-inline-form" onSubmit={async e=>{e.preventDefault();if(await command({operation:"RENAME_FOLDER",folderId:selected.id,name:folderName.trim()},"Folder renamed."))setFolderName(folderName.trim());}}>
                <label>Folder name<input required maxLength={120} value={folderName} onChange={e=>setFolderName(e.target.value)} disabled={busy}/></label>
                <button disabled={busy||!folderName.trim()||folderName.trim()===selected.name}>Rename</button></form>
              <form className="folder-inline-form" key={selected.id+":"+selected.parentFolderId} onSubmit={async e=>{e.preventDefault();const next=String(new FormData(e.currentTarget).get("parent"));await command({operation:"MOVE_FOLDER",folderId:selected.id,parentFolderId:next||null},"Folder moved.");}}>
                <label>Move under<select name="parent" defaultValue={selected.parentFolderId??""} disabled={busy}><option value="">Root</option>{folderOptions(selected.id)}</select></label>
                <button disabled={busy}>Move folder</button></form>
              {confirmDelete?<div><p>Remove <strong>{selected.name}</strong>? Only empty folders without subfolders can be removed.</p>
                <button type="button" disabled={busy} onClick={async()=>{if(await command({operation:"DELETE_FOLDER",folderId:selected.id},"Empty folder removed."))chooseFolder("");}}>Confirm removal</button>
                <button type="button" disabled={busy} onClick={()=>setConfirmDelete(false)}>Cancel</button></div>
              :<button type="button" disabled={busy||selected.documentCount>0||folders.some(f=>f.parentFolderId===selected.id)} onClick={()=>setConfirmDelete(true)}>Remove empty folder</button>}
            </>}
          </section>
          <section className="approval-box"><h3>File a document</h3>
            <label>Find document<input type="search" placeholder="Document number or title" value={docQuery} onChange={e=>{setDocQuery(e.target.value);chooseDocument("");}} disabled={busy}/></label>
            <label>Document<select value={documentId} onChange={e=>chooseDocument(e.target.value)} disabled={busy}><option value="">Choose a document</option>
              {matching.slice(0,50).map(d=><option key={d.documentId} value={d.documentId}>{d.documentNumber} · {d.title}</option>)}</select></label>
            {matching.length>50&&<p>Showing the first 50 of {matching.length} matching document identities. Refine your search.</p>}
            {selectedDoc&&<form className="folder-inline-form" onSubmit={async e=>{e.preventDefault();await command({operation:"PLACE_DOCUMENT",documentId:selectedDoc.documentId,folderId:destination||null},destination?"Document filed.":"Document moved to Unfiled.");}}>
              <label>Destination<select value={destination} onChange={e=>setDestination(e.target.value)} disabled={busy}><option value="">Unfiled</option>{folderOptions()}</select></label>
              <button className="primary-button" disabled={busy||destination===(selectedDoc.folderId??"")}>Save placement</button></form>}
            <p>Folder placement applies to the document and its revision history, not to a separate copy.</p>
          </section>
        </>}
      </div>
    </dialog>}
  </>;
}
