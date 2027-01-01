"use client";
import {useEffect,useRef,useState} from "react";
import {downloadCommercialCsvFile} from "@/lib/platform/commercial-csv";

export function DocumentRegisterDownload({params,disabled}:{params:string;disabled:boolean}){
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(""),[error,setError]=useState(false);
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>active.current?.abort(),[]);
  async function download(){
    if(active.current||disabled)return;
    const controller=new AbortController();
    active.current=controller;
    setBusy(true);setMessage("");setError(false);
    try{
      const response=await fetch("/api/documents/register-export?"+params,{credentials:"same-origin",cache:"no-store",signal:controller.signal});
      if(!response.ok)throw new Error((await response.json().catch(()=>null))?.error||"Register download failed.");
      if(!response.headers.get("content-type")?.startsWith("text/csv"))throw new Error("Register response was not a CSV file.");
      const contents=await response.blob();
      if(controller.signal.aborted)return;
      downloadCommercialCsvFile("trace-qms-document-register.csv",contents);
      setMessage("Document register downloaded.");
    }catch(err){
      if(!controller.signal.aborted){setError(true);setMessage(err instanceof Error?err.message:"Register download failed.");}
    }finally{
      if(!controller.signal.aborted){setBusy(false);active.current=null;}
    }
  }
  const includesSubfolders=new URLSearchParams(params).get("includeSubfolders")==="true";
  return <div className="toolbar document-library-toolbar">
    <button type="button" className="secondary-button" onClick={download} disabled={disabled||busy}>{busy?"Preparing register…":"Download document register (CSV)"}</button>
    <span>{includesSubfolders?"All revisions matching this folder and its subfolders, search and status; metadata only.":"All revisions matching the current folder, search and status; metadata only."}</span>
    {message&&<span role={error?"alert":"status"}>{message}</span>}
  </div>;
}
