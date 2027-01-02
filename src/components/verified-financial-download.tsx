"use client";

import {useLayoutEffect,useRef,useState} from "react";
import {expectedFinancialFilename,verifyFinancialExport} from "@/lib/billing/client-financial-export-scope";
import {downloadCommercialFile} from "@/lib/platform/commercial-csv";

type Props={
 href:string;label:string;scopeKey?:string;disabled?:boolean;invoiceNumber?:string;inline?:boolean;
};

/** Reuse exact request verification everywhere a customer downloads a financial document.
 * The keyed instance cancels work when the observation, visibility, or scope changes.
 */
export function VerifiedFinancialDownload(props:Props){
 return <DownloadAction key={JSON.stringify([props.href,props.scopeKey,props.invoiceNumber,!!props.disabled])} {...props}/>;
}
function DownloadAction({href,label,invoiceNumber,disabled,inline=false}:Props){
 const active=useRef<AbortController|null>(null),trigger=useRef<HTMLButtonElement>(null);
 const visible=()=>Boolean(trigger.current?.isConnected&&!trigger.current.closest("[hidden], details:not([open])"));
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[receipt,setReceipt]=useState("");
 useLayoutEffect(()=>()=>active.current?.abort(),[]);
 async function download(){
  if(disabled||active.current||!visible())return;
  const controller=new AbortController();active.current=controller;
  setBusy(true);setError("");setReceipt("");
  const observer=new MutationObserver(()=>{if(!visible())controller.abort();});
  for(let ancestor:HTMLElement|null=trigger.current;ancestor;ancestor=ancestor.parentElement){
   observer.observe(ancestor,{attributes:true,attributeFilter:["hidden","open"]});
  }
  try{
   expectedFinancialFilename(href,invoiceNumber);
   const response=await fetch(href,{cache:"no-store",credentials:"same-origin",redirect:"error",signal:controller.signal});
   if(!response.ok){
    const body=await response.json().catch(()=>null);
    throw Error(typeof body?.error==="string"?body.error:"Financial download unavailable.");
   }
   const result=await verifyFinancialExport(response,href,invoiceNumber);
   if(controller.signal.aborted||!visible())return;
   downloadCommercialFile(result.filename,result.blob);
   setReceipt("Verified download · "+new Date(result.observedAt).toLocaleString(undefined,{timeZone:"UTC"})+" UTC.");
  }catch(problem){
   if(!controller.signal.aborted)setError(problem instanceof Error?problem.message:"Financial download unavailable.");
  }finally{
   observer.disconnect();
   if(active.current===controller){active.current=null;if(trigger.current?.isConnected)setBusy(false);}
  }
 }
 return <span className="billing-verified-download">
   <button ref={trigger} type="button" data-billing-download={href} className={inline?"billing-inline-action":undefined} disabled={disabled||busy} onClick={()=>void download()}>{busy?"Verifying…":label}</button>
   {error&&<span role="alert" className="billing-download-feedback">{error}</span>}
   {receipt&&<span role="status" className="billing-download-feedback">{receipt}</span>}
 </span>;
}
