"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { AcknowledgmentOversightRecord } from "@/lib/acknowledgments/oversight";

export function AcknowledgmentOversight({assignmentId,onOpenDocument,documentLoading}:{
  assignmentId:string;
  onOpenDocument:(versionId:string)=>void|Promise<boolean>;
  documentLoading:boolean;
}) {
  const [data,setData]=useState<AcknowledgmentOversightRecord|null>(null);
  const [error,setError]=useState("");
  const [loading,setLoading]=useState(true);
  const [revision,setRevision]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    fetch("/api/documents/acknowledgments/"+encodeURIComponent(assignmentId)+"/oversight",{
      cache:"no-store",credentials:"same-origin",signal:controller.signal,
    }).then(async response=>{
      if(!response.ok) throw new Error(response.status===404?"This acknowledgment is no longer assigned for the current effective revision.":response.status===403?"You no longer have acknowledgment oversight access.":response.status===401?"Your session has ended. Sign in again.":"Acknowledgment oversight could not be loaded.");
      const body=await response.json();
      if(!controller.signal.aborted){setData(body.data);setLoading(false);}
    }).catch((reason:unknown)=>{
      if(!controller.signal.aborted){setData(null);setError(reason instanceof Error?reason.message:"Acknowledgment oversight could not be loaded.");setLoading(false);}
    });
    return()=>controller.abort();
  },[assignmentId,revision]);
  return <section className="panel documents-panel" aria-labelledby="acknowledgment-oversight-title">
    <div className="panel-header"><div><h2 id="acknowledgment-oversight-title">Acknowledgment oversight</h2>
      <p>Read-only assignment details. The assigned employee must complete their own acknowledgment.</p></div>
      <Link href="/supervisor-work">Return to supervisor work</Link>
    </div>
    <div className="admin-section-stack detail-section">
      {loading&&<p role="status">Loading selected assignment…</p>}
      {error&&<p role="alert">{error}</p>}
      {data&&<><strong>{data.documentNumber} · v{data.revisionLabel} · {data.title}</strong>
        <dl><dt>Assigned employee</dt><dd>{data.recipient}</dd><dt>Assigned (UTC)</dt><dd>{new Date(data.assignedAt).toISOString().slice(0,10)}</dd>
          <dt>Due (UTC)</dt><dd>{data.dueAt?new Date(data.dueAt).toISOString().replace("T"," ").slice(0,16):"No deadline"}</dd><dt>Status</dt><dd>Outstanding</dd></dl>
        <button type="button" className="secondary-button" disabled={documentLoading} onClick={()=>void onOpenDocument(data.documentVersionId)}>Open controlled revision</button>
      </>}
      <button type="button" className="secondary-button" disabled={loading} onClick={()=>{setData(null);setError("");setLoading(true);setRevision(value=>value+1);}}>Refresh assignment</button>
    </div>
  </section>;
}
