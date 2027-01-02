"use client";

import type { QualityEventSeverity } from "@/lib/quality/events";
import type { CapaWorkItem } from "@/lib/quality/capa";
import type { QualityEventWorkspaceData } from "@/lib/quality/event-workspace";
import { filterQualityEvents, isQualityEventOverdue, type QualityEventSort, type QualityEventView } from "@/lib/quality/event-register";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { defaultCapaWorklistFilters, QualityCapaWorklist } from "./quality-capa-worklist";
import { QualityEventGovernedActions } from "./quality-event-governed-actions";

type Status="OPEN"|"INVESTIGATING"|"ACTION_REQUIRED"|"VERIFICATION"|"CLOSED";
type EventRecord={id:string;eventNumber:string;type:string;severity:QualityEventSeverity;status:Status;summary:string;ownerUserId:string|null;ownerName?:string|null;dueAt:string|null;createdAt:string};
type OwnerOption={id:string;email:string;firstName:string;lastName:string};
type Analytics={total:number;open:number;overdue:number;closed:number;byType:Array<{type:string;count:number}>;monthly:Array<{month:string;count:number}>};
type Section="register"|"capa-worklist"|"create"|"detail";
type EventList = "register" | "capa-worklist";

const eventTypes=["NONCONFORMANCE","PATIENT_COMPLAINT","PHYSICIAN_COMPLAINT","SPECIMEN_PROBLEM","TESTING_ERROR","QC_FAILURE","PT_FAILURE","EQUIPMENT_FAILURE","REPORTING_ERROR","BILLING_ADMINISTRATIVE","SAFETY_EVENT","PERSONNEL_EVENT","DEVIATION","OTHER"];
const severities=["LOW","MEDIUM","HIGH","CRITICAL"];

const statuses: Status[] = ["OPEN", "INVESTIGATING", "ACTION_REQUIRED", "VERIFICATION", "CLOSED"];
const views: { value: QualityEventView; label: string }[] = [
  { value: "all", label: "All events" },
  { value: "active", label: "Active events" },
  { value: "mine", label: "My active events" },
  { value: "overdue", label: "Overdue events" },
  { value: "unassigned", label: "Unassigned active events" },
];
const emptyFilters = { view: "all" as QualityEventView, query: "", status: "", severity: "", type: "", sort: "newest" as QualityEventSort };

async function readRegister(signal?: AbortSignal) {
  const options = { credentials: "same-origin" as const, cache: "no-store" as const, signal };
  const [eventResult, analyticsResult] = await Promise.allSettled([
    fetch("/api/quality/events", options), fetch("/api/quality/events/analytics?months=12", options),
  ]);
  const eventsResponse = eventResult.status === "fulfilled" ? eventResult.value : null;
  const analyticsResponse = analyticsResult.status === "fulfilled" ? analyticsResult.value : null;
  const [eventsBody, analyticsBody] = await Promise.all([eventsResponse?.json().catch(() => null), analyticsResponse?.json().catch(() => null)]);
  return { eventsResponse, analyticsResponse, eventsBody, analyticsBody };
}

export function QualityEventWorkspace({canManage,today,userId,initialEventId,initialActionId,initialMyCapa=false}:{canManage:boolean;today:string;userId:string;initialEventId?:string;initialActionId?:string;initialMyCapa?:boolean}){
  const [filters, setFilters] = useState(emptyFilters);
  const extraFilterCount = [filters.severity, filters.type, filters.sort !== emptyFilters.sort].filter(Boolean).length;
  const [registerState, setRegisterState] = useState<"loading" | "ready" | "failed">("loading");
  const [events,setEvents]=useState<EventRecord[]>([]);
  const [owners,setOwners]=useState<OwnerOption[]>([]);
  const [analytics,setAnalytics]=useState<Analytics|null>(null);
  const [selectedId,setSelectedId]=useState(initialEventId ?? "");
  const [capaSelection, setCapaSelection] = useState<CapaWorkItem | null>(null);
  const [section,setSection]=useState<Section>(initialEventId ? "detail" : initialMyCapa ? "capa-worklist" : "register");
  const [returnList, setReturnList] = useState<EventList>("register");
  const [worklistFilters, setWorklistFilters] = useState(initialMyCapa ? {...defaultCapaWorklistFilters,owner:"mine" as const} : defaultCapaWorklistFilters);
  const createHeading = useRef<HTMLHeadingElement>(null);
  const registerButton = useRef<HTMLButtonElement>(null);
  const worklistButton = useRef<HTMLButtonElement>(null);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const submissionLock = useRef(false);
  const [detailBusy, setDetailBusy] = useState(false);
  const [ownerLoad, setOwnerLoad] = useState<"loading"|"ready"|"failed">("loading");
  const [createUnconfirmed, setCreateUnconfirmed] = useState(false);
  const [registerRevision, setRegisterRevision] = useState(0);

  const applyRegister = useCallback(({
    eventsResponse, analyticsResponse, eventsBody, analyticsBody,
  }: Awaited<ReturnType<typeof readRegister>>) => {
    if (eventsResponse?.ok && Array.isArray(eventsBody?.data)) {
      setEvents(eventsBody.data);
      setRegisterState("ready");
      setCreateUnconfirmed(false);
    } else {
      setRegisterState("failed");
      setError(eventsBody?.error ?? "Unable to load quality events");
    }
    if (analyticsResponse?.ok) setAnalytics(analyticsBody?.data ?? null);
  }, []);

  useEffect(() => {
    if (section !== "register") return;
    const controller = new AbortController();
    void readRegister(controller.signal).then(data => {
      if (!controller.signal.aborted) applyRegister(data);
    });
    return () => controller.abort();
  }, [section, registerRevision, applyRegister]);
  useEffect(() => {
    if (section !== "create" || !canManage) return;
    const controller = new AbortController();
    fetch("/api/quality/events/owners", {credentials:"same-origin",cache:"no-store",signal:controller.signal}).then(async response => {
      const body=await response.json().catch(()=>null);
      if(!response.ok || !Array.isArray(body?.data)) throw new Error("Unable to load owners");
      if(!controller.signal.aborted){setOwners(body.data);setOwnerLoad("ready");}
    }).catch(()=>{if(!controller.signal.aborted)setOwnerLoad("failed");});
    return ()=>controller.abort();
  }, [section, canManage]);
  const eventSection = section === "detail";
  const navigationBusy = busy || detailBusy;
  useEffect(() => {
    if (section === "create") createHeading.current?.focus();
  }, [section]);
  const visibleEvents = filterQualityEvents(events, filters, userId, today);
  const ownerLabel=(id:string|null, recordedName?:string|null)=>id ? recordedName || "Assigned user" : "Unassigned";

  function openEvent(id: string, action: CapaWorkItem | null = null) {
    setError("");
    setNotice("");
    setSelectedId(id);
    setCapaSelection(action);
    setReturnList(section === "capa-worklist" ? "capa-worklist" : "register");
    setSection("detail");
  }

  function showList(list: EventList) {
    if (section === list) return;
    if(list==="register")setRegisterState("loading");
    setSection(list);
    setError("");setNotice("");
  }

  function returnToList() {
    showList(returnList);
    (returnList === "capa-worklist" ? worklistButton : registerButton).current?.focus();
  }

  function eventChanged(record: QualityEventWorkspaceData["event"]) {
    setEvents(current => current.map(event=>event.id===record.id?record:event));
  }

  async function createEvent(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if (submissionLock.current || busy || createUnconfirmed) return;
    const formElement=event.currentTarget;const form=new FormData(formElement);
    submissionLock.current = true;setBusy(true);setError("");setNotice("");
    try {
    const response=await fetch("/api/quality/events",{method:"POST",credentials:"same-origin",headers:{"content-type":"application/json"},body:JSON.stringify({
      type:String(form.get("type")),severity:String(form.get("severity")),summary:String(form.get("summary")),description:String(form.get("description"))||null,discoveredAt:new Date(String(form.get("discoveredAt"))).toISOString(),dueAt:String(form.get("dueAt"))||null,ownerUserId:String(form.get("ownerUserId")||"")||null,
    })});
    const body=await response.json().catch(()=>null);
    if(!response.ok){if(response.status>=500 || response.status===408)throw new Error("Unconfirmed creation");setError(body?.error??"Quality event could not be created");return;}
    if (!body?.data?.id || !body.data.eventNumber) throw new Error("Invalid creation response");
    formElement.reset();
    openEvent(body.data.id);
    const confirmation = `Quality event ${body.data.eventNumber} created with audit evidence.`;
    setNotice(confirmation);

    } catch { setCreateUnconfirmed(true);setError("Quality event creation could not be confirmed. Return to the quality register and check recorded events before creating another."); }
    finally { submissionLock.current = false; setBusy(false); }
  }

  return <section className="panel" aria-labelledby="quality-event-workspace-heading">
    <div className="panel-header">
      <h2 id="quality-event-workspace-heading">Quality event management</h2>
      {canManage && !eventSection && section !== "create" && <button type="button" className="primary-button"
        disabled={busy || createUnconfirmed} onClick={() => {setError("");setNotice("");setOwners([]);setOwnerLoad("loading");setSection("create");}}>Create event</button>}
    </div>
    <nav className="section-nav" aria-label="Quality event sections">
      <button ref={registerButton} type="button" className={section === "register" ? "active" : ""}
        aria-current={section === "register" ? "page" : undefined} disabled={navigationBusy}
        onClick={() => showList("register")}>Quality events</button>
      <button ref={worklistButton} type="button" className={section === "capa-worklist" ? "active" : ""}
        aria-current={section === "capa-worklist" ? "page" : undefined} disabled={navigationBusy}
        onClick={() => showList("capa-worklist")}>CAPA worklist</button>
    </nav>
    {eventSection && <button type="button" className="text-button" disabled={navigationBusy} onClick={returnToList}>
      {returnList === "capa-worklist" ? "Back to CAPA worklist" : "Back to quality events"}
    </button>}
    {createUnconfirmed && section!=="create" && <p role="alert">Return to the quality register and review the latest events before creating another.</p>}{error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}{busy&&<p role="status">Saving quality event changes…</p>}

    {section==="register"&&<div className="module-section-stack">
      <form className="admin-form" onSubmit={event => event.preventDefault()}>
        <label>Event view<select value={filters.view} onChange={event => {
          const view = views.find(option => option.value === event.target.value)?.value ?? "all";
          setFilters(current => ({ ...current, view, status: view !== "all" && current.status === "CLOSED" ? "" : current.status }));
        }}>
          {views.map(view => <option key={view.value} value={view.value}>{view.label}</option>)}
        </select></label>
        <label>Search quality events<input type="search" placeholder="Event number or summary" value={filters.query}
          onChange={event => setFilters(current => ({ ...current, query: event.target.value }))} /></label>
        <label>Status<select value={filters.status} onChange={event => setFilters(current => ({ ...current, status: event.target.value }))}>
          <option value="">All statuses</option>
          {statuses.filter(status => filters.view === "all" || status !== "CLOSED").map(status =>
            <option key={status} value={status}>{status.replaceAll("_", " ")}</option>)}
        </select></label>
        <button className="secondary-button" type="button" disabled={filters === emptyFilters} onClick={() => setFilters(emptyFilters)}>Clear filters</button>
        <details className="workspace-disclosure quality-register-filters">
          <summary>More filters and sorting{extraFilterCount > 0 && ` · ${extraFilterCount} applied`}</summary>
          <div className="admin-form workspace-disclosure-content">
            <label>Severity<select value={filters.severity} onChange={event => setFilters(current => ({ ...current, severity: event.target.value }))}>
              <option value="">All severities</option>
              {severities.map(severity => <option key={severity} value={severity}>{severity}</option>)}
            </select></label>
            <label>Event type<select value={filters.type} onChange={event => setFilters(current => ({ ...current, type: event.target.value }))}>
              <option value="">All event types</option>
              {eventTypes.map(type => <option key={type} value={type}>{type.replaceAll("_", " ")}</option>)}
            </select></label>
            <label>Sort by<select value={filters.sort} onChange={event => setFilters(current => ({ ...current, sort: event.target.value as QualityEventSort }))}>
              <option value="newest">Newest recorded</option>
              <option value="due">Earliest due date</option>
              <option value="severity">Highest severity</option>
            </select></label>
          </div>
        </details>
      </form>
      {registerState === "ready" && <>
        <p role="status">Showing {visibleEvents.length} of {events.length} quality events</p>
        <div className="table-wrap"><table>
          <thead><tr><th>Event</th><th>Type</th><th>Severity</th><th>Status</th><th>Owner</th><th>Due</th></tr></thead>
          <tbody>
            {visibleEvents.map(event => <tr key={event.id}>
              <td><button className="secondary-button" type="button" onClick={() => openEvent(event.id)}>{event.eventNumber}</button><br />{event.summary}</td>
              <td>{event.type.replaceAll("_", " ")}</td>
              <td>{event.severity}</td>
              <td>{event.status.replaceAll("_", " ")}{isQualityEventOverdue(event, today) ? " · OVERDUE" : ""}</td>
              <td>{ownerLabel(event.ownerUserId, event.ownerName)}</td>
              <td>{event.dueAt?.slice(0, 10) ?? "—"}</td>

            </tr>)}
            {!visibleEvents.length && <tr><td colSpan={6}>{events.length
              ? "No quality events match these filters."
              : "No quality events have been recorded."}</td></tr>}
          </tbody>
        </table></div>
      </>}
      {analytics && <details className="workspace-disclosure">
        <summary>12-month event trends</summary>
        <div className="workspace-disclosure-content">
          <p>Total: <strong>{analytics.total}</strong> · Open: <strong>{analytics.open}</strong> · Overdue: <strong>{analytics.overdue}</strong> · Closed: <strong>{analytics.closed}</strong></p>
          {analytics.byType.length > 0 && <p>Leading event types: {analytics.byType.slice(0, 5).map(item => `${item.type} (${item.count})`).join(" · ")}</p>}
          {analytics.monthly.length > 0 && <p>Monthly trend: {analytics.monthly.map(item => `${item.month}: ${item.count}`).join(" · ")}</p>}
        </div>
      </details>}
      {registerState === "failed" && <button type="button" className="secondary-button" onClick={()=>{setError("");setRegisterState("loading");setRegisterRevision(r=>r+1);}}>Retry loading register</button>}
      {registerState === "loading" && <p role="status">Loading quality events…</p>}
    </div>}

    {section === "capa-worklist" && <QualityCapaWorklist userId={userId} today={today} filters={worklistFilters}
      onFiltersChange={setWorklistFilters}
      onOpen={item => openEvent(item.eventId, item)} />}

    {section==="create"&&canManage&&<div className="module-section-stack"><div className="section-heading"><div><h3 ref={createHeading} tabIndex={-1}>Create quality event</h3><p>Record a manually discovered quality event. Assign an active owner now, or leave the event unassigned.</p></div></div><form onSubmit={createEvent} className="admin-form" aria-busy={busy}>
      <label>Event type<select disabled={busy} name="type" defaultValue="NONCONFORMANCE" required>{eventTypes.map(type=><option key={type} value={type}>{type.replaceAll("_"," ")}</option>)}</select></label>
      <label>Severity<select disabled={busy} name="severity" defaultValue="MEDIUM" required>{severities.map(severity=><option key={severity} value={severity}>{severity}</option>)}</select></label>
      <label>Summary<input disabled={busy} name="summary" maxLength={240} required /></label><label>Description<textarea disabled={busy} name="description" maxLength={5000}/></label><label>Discovered at<input disabled={busy} name="discoveredAt" type="datetime-local" required/></label><label>Due date<input disabled={busy} name="dueAt" type="date"/></label>
      <label>Owner (optional)<select name="ownerUserId" defaultValue="" disabled={busy || ownerLoad!=="ready"}><option value="">Unassigned</option>{owners.map(owner=><option key={owner.id} value={owner.id}>{owner.firstName} {owner.lastName} · {owner.email}</option>)}</select></label>
      {ownerLoad==="loading" && <p role="status">Loading eligible owners…</p>}
      {ownerLoad==="failed" && <p role="alert">Owner directory unavailable. You can create an unassigned event and assign it later.</p>}
      <button type="submit" disabled={busy || createUnconfirmed || ownerLoad==="loading"}>{busy ? "Creating quality event…" : "Create quality event"}</button>
    </form></div>}

    {eventSection && selectedId && <QualityEventGovernedActions key={selectedId}
      eventId={selectedId}
      initialActionId={capaSelection?.id??(selectedId===initialEventId?initialActionId:undefined)}
      canManage={canManage}
      onBusyChange={setDetailBusy}
      onChanged={eventChanged}
    />}
  </section>;
}
