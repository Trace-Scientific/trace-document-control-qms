"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { MyAcknowledgments } from "./my-acknowledgments";
import { recoverWorkPage,workPageCount,myWorkLink,myWorkPriorities,myWorkPriorityLabels,myWorkSourceLabels,type MyWorkFilter,type MyWorkPage } from "@/lib/workspace/my-work";

import { supervisorWorkLink,type SupervisorWorkFilter,type SupervisorWorkPage,type SupervisorWorkItem } from "@/lib/workspace/supervisor-work";

const initialFilter: SupervisorWorkFilter = { source:"ALL", priority:"ALL", search:"", page:1 };

export function MyWorkCenter({organizationId,supervisor=false}:{organizationId:string;supervisor?:boolean}){
  const [filter,setFilter]=useState(initialFilter);
  const [search,setSearch]=useState("");
  const [data,setData]=useState<MyWorkPage|SupervisorWorkPage|null>(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  const [reload,setReload]=useState(0);
  const [available,setAvailable]=useState<MyWorkPage["availableSources"]>([]);
  const [personnelOptions,setPersonnelOptions]=useState<SupervisorWorkPage["options"]|null>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{
    const controller=new AbortController();
    const params=new URLSearchParams({source:filter.source,priority:filter.priority,search:filter.search,page:String(filter.page)});
    if(supervisor)for(const key of ["employeeId","siteId","departmentId"] as const)if(filter[key])params.set(key,filter[key]!);
    fetch(`/api/workspace/${supervisor?"supervisor-work":"my-work"}?${params}`,{cache:"no-store",credentials:"same-origin",signal:controller.signal})
      .then(async response=>{
        if(!response.ok)throw new Error(response.status===403?"Work access has changed. Reset filters and try again.":response.status===401?"Your session has ended. Sign in again.":"Your work could not be loaded.");
        const body:{data:MyWorkPage|SupervisorWorkPage}=await response.json();
        if(!controller.signal.aborted){
          const lastPage=recoverWorkPage(body.data.page,body.data.matched,body.data.pageSize);
          if(lastPage<body.data.page){
            setFilter(current=>({...current,page:lastPage}));
            return;
          }
          setData(body.data);setPersonnelOptions("options" in body.data&&body.data.personnelFilters?body.data.options:null);
          setAvailable(body.data.availableSources);setLoading(false);
        }
      })
      .catch((reason:unknown)=>{
        if(!controller.signal.aborted){setData(null);setPersonnelOptions(null);setAvailable([]);setLoading(false);setError(reason instanceof Error?reason.message:"Your work could not be loaded.");}
      });
    return()=>controller.abort();
  },[filter,reload,supervisor]);
  function changeFilter(next:SupervisorWorkFilter){
    setData(null);setError("");setLoading(true);setFilter(next);setReload(value=>value+1);
  }
  function refresh(){
    heading.current?.focus();
    changeFilter(filter);
  }
  function applySearch(event:FormEvent<HTMLFormElement>){event.preventDefault();changeFilter({...filter,search:search.trim(),page:1});}
  const totalPages=data?workPageCount(data.matched,data.pageSize):1;

  return <section className="module-section-stack" aria-labelledby="my-work-heading">
    <div className="section-heading"><div>
      <h1 id="my-work-heading" ref={heading} tabIndex={-1}>{supervisor?"Supervisor work":"My work"}</h1>
      <p>{supervisor?"Organization-authorized oversight of outstanding assignments, verification and quality follow-ups.":"Your outstanding training, periodic reviews, acknowledgments, CAPA actions, management review follow-ups, QA schedules and risk reviews, where authorized."}</p>
    </div><button type="button" className="secondary-button" disabled={loading} onClick={refresh}>Refresh work</button></div>
    {error&&<p role="alert">{error} <button type="button" onClick={()=>{setSearch("");changeFilter(initialFilter);}}>Reset filters and retry</button></p>}
    {data&&<div className="my-work-summary" aria-label={supervisor?"Authorized filtered assignment counts":"Current assignment counts"}>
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
        <label>Find work<input type="search" value={search} onChange={event=>setSearch(event.target.value)} maxLength={100} placeholder={supervisor?"Reference, title or owner":"Reference or title"}/></label>
        {supervisor&&personnelOptions&&<>
          {(["employeeId","siteId","departmentId"] as const).map((key,i)=><label key={key}>{["Employee","Owner job site","Owner job department"][i]}
            <select value={filter[key]??""} onChange={event=>changeFilter({...filter,[key]:event.target.value||undefined,page:1})}>
              <option value="">All</option>{personnelOptions[(["employees","sites","departments"] as const)[i]].map(option=><option key={option.id} value={option.id}>{option.label}</option>)}
            </select></label>)}
          {personnelOptions.truncated&&<p>Directory choices are limited to the first 500 per category. Use owner search for other assignments.</p>}
        </>}
        <button type="submit" className="secondary-button">Search</button>
        <button type="button" className="secondary-button" onClick={()=>{setSearch("");changeFilter(initialFilter);}}>Clear filters</button>
      </form>
      {loading&&<p role="status">{supervisor?"Loading supervisor work…":"Loading your current work…"}</p>}
      {data&&<>
        <p role="status">{data.matched} matching of {data.total} outstanding items · as of {new Date(data.observedAt).toLocaleString()}</p>
        {supervisor&&<p>Counts reflect authorized outstanding work after employee, site and department filters. Site and department describe the owner’s current job assignment, not the location of a quality event or document. Unlinked owners are excluded when personnel filters are used. They remain visible without filters.</p>}
        <p>Due soon means today for calendar deadlines or within 24 hours for timed deadlines. Dates are displayed in UTC. Items awaiting manager verification are separated from learner-actionable work. CAPA checks do not inherit the original action deadline. QA indicators show their earliest incomplete window, including the next scheduled window. Risk reviews use only the latest non-retired assessment.</p>
        {data.items.length>0?<div className="table-wrap"><table>
          <thead><tr><th scope="col">Work type</th><th scope="col">Reference / item</th>{supervisor&&<th scope="col">Owner</th>}<th scope="col">Status</th><th scope="col">Due (UTC)</th><th scope="col">Open</th></tr></thead>
          <tbody>{data.items.map(item=><tr key={item.source+":"+item.id}>
            <td>{myWorkSourceLabels[item.source]}</td><td><strong>{item.reference}</strong><p>{item.title}</p></td>
            {supervisor&&<td>{(item as SupervisorWorkItem).owner}</td>}
            <td><strong>{myWorkPriorityLabels[item.priority]}</strong><p>{item.stage}</p></td>
            <td>{item.dueOn??"—"}</td>
            <td>{supervisor?<Link href={supervisorWorkLink(item).href} prefetch={false}>{supervisorWorkLink(item).label}</Link>:item.source==="ACKNOWLEDGMENT"?<MyAcknowledgments organizationId={organizationId} targetAssignmentId={item.id} buttonLabel="Open acknowledgment" onClosed={refresh}/>
              :<Link href={myWorkLink(item)??"/my-work"} prefetch={false}>Open {item.source==="TRAINING"?"assignment":"record"}</Link>}</td>
          </tr>)}</tbody>
        </table></div>:<p>{data.availableSources.length===0?"No personal work categories are available to this account.":data.total===0?(supervisor?"No outstanding items in the authorized queues for these personnel filters.":"You have no outstanding items in the available queues."):"No items match these filters."}</p>}
        <div className="module-action-row">
          <button type="button" disabled={data.page<=1} onClick={()=>changeFilter({...filter,page:Math.max(1,filter.page-1)})}>Previous</button>
          <span>Page {data.page} of {totalPages}</span>
          <button type="button" disabled={data.page>=totalPages||data.page>=10000} onClick={()=>changeFilter({...filter,page:filter.page+1})}>Next</button>
        </div>
        <p>Open the original workflow to review and complete work. The work center does not change assignments, approve records or record signatures. Access and availability are rechecked in the source workspace.</p>
        {!supervisor&&data.availableSources.includes("TRAINING")&&<Link href="/my-training">Training history</Link>}
      </>}
    </div>
  </section>;
}
