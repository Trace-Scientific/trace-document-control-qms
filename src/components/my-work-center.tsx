"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { MyAcknowledgments } from "./my-acknowledgments";
import { myWorkLink,myWorkPriorities,myWorkPriorityLabels,myWorkSourceLabels,type MyWorkFilter,type MyWorkPage } from "@/lib/workspace/my-work";

const initialFilter: MyWorkFilter = { source:"ALL", priority:"ALL", search:"", page:1 };

export function MyWorkCenter({organizationId}:{organizationId:string}){
  const [filter,setFilter]=useState(initialFilter);
  const [search,setSearch]=useState("");
  const [data,setData]=useState<MyWorkPage|null>(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  const [reload,setReload]=useState(0);
  const [available,setAvailable]=useState<MyWorkPage["availableSources"]>([]);
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{
    const controller=new AbortController();
    const params=new URLSearchParams({source:filter.source,priority:filter.priority,search:filter.search,page:String(filter.page)});
    fetch(`/api/workspace/my-work?${params}`,{cache:"no-store",credentials:"same-origin",signal:controller.signal})
      .then(async response=>{
        if(!response.ok)throw new Error(response.status===403?"Work access has changed. Reset filters and try again.":response.status===401?"Your session has ended. Sign in again.":"Your work could not be loaded.");
        const body:{data:MyWorkPage}=await response.json();
        if(!controller.signal.aborted){setData(body.data);setAvailable(body.data.availableSources);setLoading(false);}
      })
      .catch((reason:unknown)=>{
        if(!controller.signal.aborted){setData(null);setAvailable([]);setLoading(false);setError(reason instanceof Error?reason.message:"Your work could not be loaded.");}
      });
    return()=>controller.abort();
  },[filter,reload]);
  function changeFilter(next:MyWorkFilter){
    setData(null);setError("");setLoading(true);setFilter(next);setReload(value=>value+1);
  }
  function refresh(){
    heading.current?.focus();
    changeFilter(filter);
  }
  function applySearch(event:FormEvent<HTMLFormElement>){event.preventDefault();changeFilter({...filter,search:search.trim(),page:1});}
  const totalPages=data?Math.max(1,Math.ceil(data.matched/data.pageSize)):1;

  return <section className="module-section-stack" aria-labelledby="my-work-heading">
    <div className="section-heading"><div>
      <h1 id="my-work-heading" ref={heading} tabIndex={-1}>My work</h1>
      <p>Your outstanding training, periodic reviews, acknowledgments, CAPA actions and management review follow-ups, where authorized.</p>
    </div><button type="button" className="secondary-button" disabled={loading} onClick={refresh}>Refresh work</button></div>
    {error&&<p role="alert">{error} <button type="button" onClick={()=>{setSearch("");changeFilter(initialFilter);}}>Reset filters and retry</button></p>}
    {data&&<div className="my-work-summary" aria-label="Current assignment counts">
      {myWorkPriorities.map(priority=><button key={priority} type="button" className="admin-overview-card" aria-pressed={filter.priority===priority}
        onClick={()=>changeFilter({...filter,priority:filter.priority===priority?"ALL":priority,page:1})}>
        <strong>{data.priorityCounts[priority]??0}</strong><span>{myWorkPriorityLabels[priority]}</span>
      </button>)}
    </div>}
    <div className="detail-section">
      <form className="admin-form" onSubmit={applySearch}>
        <label>Work type<select value={filter.source} onChange={event=>changeFilter({...filter,source:event.target.value as MyWorkFilter["source"],page:1})}>
          <option value="ALL">All available work</option>{available.map(source=><option key={source} value={source}>{myWorkSourceLabels[source]}{data?` (${data.sourceCounts[source]??0})`:""}</option>)}
        </select></label>
        <label>Priority<select value={filter.priority} onChange={event=>changeFilter({...filter,priority:event.target.value as MyWorkFilter["priority"],page:1})}>
          <option value="ALL">All priorities</option>{myWorkPriorities.map(priority=><option key={priority} value={priority}>{myWorkPriorityLabels[priority]}</option>)}
        </select></label>
        <label>Find work<input type="search" value={search} onChange={event=>setSearch(event.target.value)} maxLength={100} placeholder="Reference or title"/></label>
        <button type="submit" className="secondary-button">Search</button>
        <button type="button" className="secondary-button" onClick={()=>{setSearch("");changeFilter(initialFilter);}}>Clear filters</button>
      </form>
      {loading&&<p role="status">Loading your current work…</p>}
      {data&&<>
        <p role="status">{data.matched} matching of {data.total} outstanding items · as of {new Date(data.observedAt).toLocaleString()}</p>
        <p>Due soon means today for calendar deadlines or within 24 hours for timed deadlines. Dates are displayed in UTC. Items awaiting manager verification are separated from learner-actionable work. CAPA checks do not inherit the original action deadline.</p>
        {data.items.length>0?<div className="table-wrap"><table>
          <thead><tr><th scope="col">Work type</th><th scope="col">Reference / item</th><th scope="col">Status</th><th scope="col">Due (UTC)</th><th scope="col">Open</th></tr></thead>
          <tbody>{data.items.map(item=><tr key={item.source+":"+item.id}>
            <td>{myWorkSourceLabels[item.source]}</td><td><strong>{item.reference}</strong><p>{item.title}</p></td>
            <td><strong>{myWorkPriorityLabels[item.priority]}</strong><p>{item.stage}</p></td>
            <td>{item.dueOn??"—"}</td>
            <td>{item.source==="ACKNOWLEDGMENT"?<MyAcknowledgments organizationId={organizationId} targetAssignmentId={item.id} buttonLabel="Open acknowledgment" onClosed={refresh}/>
              :<Link href={myWorkLink(item)??"/my-work"} prefetch={false}>Open {item.source==="TRAINING"?"assignment":"record"}</Link>}</td>
          </tr>)}</tbody>
        </table></div>:<p>{data.availableSources.length===0?"No personal work categories are available to this account.":data.total===0?"You have no outstanding items in the available queues.":"No items match these filters."}</p>}
        <div className="module-action-row">
          <button type="button" disabled={data.page<=1} onClick={()=>changeFilter({...filter,page:Math.max(1,filter.page-1)})}>Previous</button>
          <span>Page {data.page} of {totalPages}</span>
          <button type="button" disabled={data.page>=totalPages||data.page>=10000} onClick={()=>changeFilter({...filter,page:filter.page+1})}>Next</button>
        </div>
        <p>Open the original workflow to review and complete work. The work center does not change assignments, approve records or record signatures. Access and availability are rechecked in the source workspace.</p>
        {data.availableSources.includes("TRAINING")&&<Link href="/my-training">Training history</Link>}
      </>}
    </div>
  </section>;
}
