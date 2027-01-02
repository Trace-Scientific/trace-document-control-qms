"use client";
import { useEffect, useState } from "react";
import {
  actionableOnboardingSteps, onboardingLabels, onboardingSteps,
  type OnboardingQueue, type OnboardingQueueFilter, type OnboardingQueueRow,
} from "@/lib/platform/customer-onboarding-readiness";
import styles from "./platform-administration-shell.module.css";

const initialFilter:OnboardingQueueFilter={search:"",status:"ALL",step:"ATTENTION",page:1};

export function PlatformOnboardingQueue({active,disabled,onOpen,actionLabel,version}:{
  active:boolean;disabled:boolean;version:number;onOpen:(row:OnboardingQueueRow)=>void;
  actionLabel:(row:OnboardingQueueRow)=>string;
}){
  const [filter,setFilter]=useState(initialFilter),[search,setSearch]=useState(""),[revision,setRevision]=useState(0);
  const [result,setResult]=useState<OnboardingQueue|null>(null),[loaded,setLoaded]=useState(""),[error,setError]=useState("");
  const query=new URLSearchParams({search:filter.search,status:filter.status,step:filter.step,page:String(filter.page)}).toString();
  const key=query+":"+revision+":"+version,current=loaded===key?result:null;
  useEffect(()=>{
    if(!active)return;
    const controller=new AbortController();
    void fetch("/api/platform/customers/onboarding-queue?"+query,{cache:"no-store",signal:controller.signal})
      .then(async response=>{
        const payload=await response.json();
        if(!response.ok)throw new Error(typeof payload.error==="string"?payload.error:"Onboarding queue unavailable.");
        if(!controller.signal.aborted){setResult(payload.data);setError("");setLoaded(key);}
      }).catch(e=>{if(!controller.signal.aborted){setResult(null);setError(e instanceof Error?e.message:"Onboarding queue unavailable.");setLoaded(key);}});
    return()=>controller.abort();
  },[active,query,key]);
  const attention=current? actionableOnboardingSteps.reduce((total,step)=>total+(current.counts[step]??0),0):0;
  return <section className={styles.card} hidden={!active} aria-label="Customer onboarding queue">
    <h3>Customer onboarding and setup queue</h3>
    <p>Recommended next actions from recorded customer, subscription and laboratory setup evidence. These are not activation approvals or release readiness checks.</p>
    <form className={styles.toolbar} onSubmit={e=>{e.preventDefault();setFilter(f=>({...f,search:search.trim(),page:1}));}}>
      <label>Find customer<input type="search" maxLength={240} value={search} disabled={disabled} onChange={e=>setSearch(e.target.value)}/></label>
      <button type="submit" disabled={disabled}>Search</button>
      <label>Customer status<select value={filter.status} disabled={disabled} onChange={e=>setFilter(f=>({...f,status:e.target.value as OnboardingQueueFilter["status"],page:1}))}>
        <option value="ALL">All non-suspended customers</option><option value="PROSPECT">Prospect</option><option value="ONBOARDING">Onboarding</option><option value="ACTIVE">Active</option>
      </select></label>
      <label>Recommended next action<select value={filter.step} disabled={disabled} onChange={e=>setFilter(f=>({...f,step:e.target.value as OnboardingQueueFilter["step"],page:1}))}>
        <option value="ATTENTION">Needs follow-up</option><option value="ALL">All setup states</option>
        {onboardingSteps.filter(step=>step!=="INACTIVE_ACCOUNT").map(step=><option key={step} value={step}>{onboardingLabels[step]}</option>)}
      </select></label>
      <button type="button" disabled={disabled} onClick={()=>setRevision(n=>n+1)}>Refresh queue</button>
    </form>
    {!current&&loaded!==key&&<p role="status">Loading customer setup evidence…</p>}
    {loaded===key&&error&&<p role="alert">{error}</p>}
    {current&&<>
      <p role="status">{current.matched} customers matched search and status · {attention} need follow-up · {current.counts.SETUP_COMPLETE??0} recorded setup complete
        {!!current.counts.BILLING_RESTRICTED&&` · ${current.counts.BILLING_RESTRICTED} billing readiness unavailable`} · observed {new Date(current.observedAt).toLocaleString()}</p>
      {!current.total?<p>No customers match this next action.</p>:<div className="table-wrap"><table>
        <thead><tr><th>Customer</th><th>Status</th><th>Recommended next action</th><th>Continue</th></tr></thead>
        <tbody>{current.rows.map(row=><tr key={row.id}><td>{row.displayName}<br/><small>{row.accountCode}</small></td>
          <td>{row.progress.customerStatus.toLowerCase()}</td><td>{onboardingLabels[row.step]}
            {row.step==="ENROLLMENT"&&row.progress.administratorEnrollment==="COMPLETED"&&<p>Enrollment recorded; eligible activation administrator unavailable.</p>}
            {row.step==="SUBSCRIPTION"&&row.progress.subscription&&<p>{row.progress.subscription.toLowerCase()}</p>}
          </td><td><button type="button" disabled={disabled} onClick={()=>onOpen(row)}>{actionLabel(row)}</button></td></tr>)}</tbody>
      </table></div>}
      <div className={styles.toolbar}>
        <button type="button" disabled={disabled||filter.page===1} onClick={()=>setFilter(f=>({...f,page:f.page-1}))}>Previous</button>
        <span>Page {filter.page} of {Math.max(1,Math.ceil(current.total/current.pageSize))} · {current.total} matching actions</span>
        <button type="button" disabled={disabled||filter.page*current.pageSize>=current.total} onClick={()=>setFilter(f=>({...f,page:f.page+1}))}>Next</button>
      </div>
    </>}
  </section>;
}
