"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { loadWorkspaceRecords, submitWorkspaceChange } from "@/lib/workspace-submission";
import { RecordRetentionPanel, retentionLabels, retentionBlock } from "./record-retention-panel";
import type { RecordRetentionClassification } from "@/lib/retention/record-projection";
import { GovernedEvidenceFilePicker } from "./governed-evidence-file-picker";

type RecordType = { id: string; code: string; name: string; description: string | null; active: boolean };
type QualityRecord = { id: string; recordTypeId: string; recordNumber: string; title: string; status: "ACTIVE" | "ARCHIVED"; occurredAt: string | null; fileId: string | null; createdAt: string;retentionState:RecordRetentionClassification;activeHoldCount:number;retentionPolicyCount:number;retentionEligibleAt:string|null };
type RegisterFilters = {query:string;status:QualityRecord["status"]|"ALL";retention:RecordRetentionClassification|"ALL";recordTypeId:string;recordId:string;start:string;end:string};
const emptyFilters: RegisterFilters={query:"",status:"ALL",retention:"ALL",recordTypeId:"",recordId:"",start:"",end:""};
type RegisterPage={rows:QualityRecord[];total:number;pageSize:number;hasMore:boolean;observedAt:string};
type Section = "library" | "create" | "types";

export function RecordManagementWorkspace({ canCreate, canArchive, canExport, canConfigureTypes, canManageRetention=false,initialRecordId }: { canCreate: boolean; canArchive: boolean; canExport: boolean; canConfigureTypes: boolean;canManageRetention?:boolean;initialRecordId?:string }) {
  const [types, setTypes] = useState<RecordType[]>([]);
  const [records, setRecords] = useState<QualityRecord[]>([]);
  const [draftFilters,setDraftFilters]=useState({...emptyFilters,recordId:initialRecordId??""});
  const [appliedFilters,setAppliedFilters]=useState({...emptyFilters,recordId:initialRecordId??""});
  const [page,setPage]=useState(1);
  const [total,setTotal]=useState(0);
  const [hasMore,setHasMore]=useState(false);
  const [observedAt,setObservedAt]=useState("");
  const [exportOpen,setExportOpen]=useState(false);
  const filtersEdited=JSON.stringify({...draftFilters,query:draftFilters.query.trim()})!==JSON.stringify(appliedFilters);
  const scope=Object.fromEntries(Object.entries(appliedFilters).filter(([,value])=>value!==""));
  const queryString=new URLSearchParams({...scope,page:String(page)}).toString();
  const [managedRecordId, setManagedRecordId] = useState("");
  const [recordAction, setRecordAction] = useState<"" | "archive" | "export">("");
  const libraryHeading = useRef<HTMLHeadingElement>(null);
  const manageButton = useRef<HTMLButtonElement | null>(null);
  const restoreFocus = useRef(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [refreshRequired, setRefreshRequired] = useState(false);
  const [pickerVersion, setPickerVersion] = useState(0);
  const [attachmentPending, setAttachmentPending] = useState(false);
  const [section, setSection] = useState<Section>("library");
  const operationInProgress = useRef(false);
  const busy = Boolean(pending);
  const actionsDisabled = busy || loading || loadError || refreshRequired;

  const load = useCallback((signal?: AbortSignal) => Promise.allSettled([
    loadWorkspaceRecords<RecordType>("/api/records/types", signal),
    fetch("/api/records/register?"+queryString,{cache:"no-store",signal}).then(async response=>{
      if(!response.ok)throw new Error("Record register unavailable.");
      const body=await response.json();
      if(!Array.isArray(body?.data?.rows))throw new Error("Record register unavailable.");
      return body.data as RegisterPage;
    }),
  ]).then(([recordTypes, recordList]) => {
    if (signal?.aborted) return false;
    if (recordTypes.status === "fulfilled") setTypes(recordTypes.value);
    if (recordList.status === "fulfilled") {setRecords(recordList.value.rows);setTotal(recordList.value.total);setHasMore(recordList.value.hasMore);setObservedAt(recordList.value.observedAt);
      const last=Math.min(1000000,Math.max(1,Math.ceil(recordList.value.total/recordList.value.pageSize)));
      if(page>last){setPage(last);setRecords([]);setLoading(true);setManagedRecordId("");setRecordAction("");return true;}}
    const loaded = recordTypes.status === "fulfilled" && recordList.status === "fulfilled";
    setLoadError(!loaded);
    setLoading(false);
    return loaded;
  }), [queryString,page]);

  useEffect(() => {
    const request = new AbortController();
    void load(request.signal);
    return () => request.abort();
  }, [load]);

  function retryLoad() {
    setLoading(true);
    setLoadError(false);
    void load();
  }

  const typeById = useMemo(() => new Map(types.map((type) => [type.id, type])), [types]);
  const visibleRecords = records;
  function changeRegister(filters:RegisterFilters,nextPage:number) {
    // A new applied request must never leave old-page records actionable.
    if(JSON.stringify(filters)===JSON.stringify(appliedFilters)&&nextPage===page)return;
    setLoading(true);setLoadError(false);setManagedRecordId("");setRecordAction("");setError("");setExportOpen(false);
    setRecords([]);setAppliedFilters(filters);setPage(nextPage);
  }
  const showActionError = section === "library" && visibleRecords.some(record => record.id === managedRecordId);

  useEffect(() => {
    if (managedRecordId || !restoreFocus.current) return;
    restoreFocus.current = false;
    if (manageButton.current?.isConnected) manageButton.current.focus();
    else libraryHeading.current?.focus();
  }, [managedRecordId]);

  function closeRecordActions() {
    restoreFocus.current = true;
    setManagedRecordId("");
    setRecordAction("");
  }

  async function saveChange(
    path: string,
    input: object,
    feedback: { saving: string; success: string; failure: string },
    form?: HTMLFormElement,
  ) {
    if (actionsDisabled || operationInProgress.current) return false;
    operationInProgress.current = true;
    setPending(feedback.saving);
    setNotice("");
    setError("");
    try {
      const result = await submitWorkspaceChange(path, input, feedback.failure);
      if (result.status === "rejected") {
        setError(result.message);
        return false;
      }
      if (result.status === "unconfirmed") {
        setRefreshRequired(true);
        setError("The change could not be confirmed. Reload the page and check the record library before retrying.");
        return false;
      }
      form?.reset();
      setPending("Refreshing regulated records…");
      if (await load()) {
        setNotice(feedback.success);
      } else {
        setRefreshRequired(true);
        setNotice(`${feedback.success} The records could not be refreshed. Reload the page to see the saved change.`);
      }
      return true;
    } finally {
      operationInProgress.current = false;
      setPending("");
    }
  }

  async function createType(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canConfigureTypes) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const code = String(data.get("code"));
    await saveChange("/api/records/types", {
      code,
      name: String(data.get("name")),
      description: String(data.get("description")) || null,
    }, {
      saving: "Creating record type…",
      success: `Record type ${code.trim().toUpperCase()} created with audit evidence.`,
      failure: "Record type could not be created.",
    }, form);
  }

  async function createRecord(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canCreate || actionsDisabled || attachmentPending || operationInProgress.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const recordNumber = String(data.get("recordNumber"));
    const occurredAt = String(data.get("occurredAt"));
    const occurredDate = occurredAt ? new Date(occurredAt) : null;
    if (occurredDate && Number.isNaN(occurredDate.getTime())) {
      setNotice("");
      setError("Enter a valid date and time in Occurred at.");
      return;
    }
    if (await saveChange("/api/records", {
      recordTypeId: String(data.get("recordTypeId")),
      recordNumber,
      title: String(data.get("title")),
      occurredAt: occurredDate?.toISOString() ?? null,
      fileId: String(data.get("fileId") ?? "") || null,
    }, {
      saving: "Creating regulated record…",
      success: `Record ${recordNumber.trim()} created with audit evidence.`,
      failure: "Record could not be created.",
    }, form)) setPickerVersion((current) => current + 1);
  }

  async function submitRecordAction(event: FormEvent<HTMLFormElement>, record: QualityRecord) {
    event.preventDefault();
    if (!recordAction || actionsDisabled || operationInProgress.current) return;
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
    if (!reason) {
      setError("Enter a reason for this record action.");
      return;
    }
    if (recordAction === "export") {
      if (canExport && record.fileId) await exportRecord(record, reason);
      return;
    }
    if (!canArchive || record.status !== "ACTIVE" || retentionBlock(record.retentionState)) return;
    if (await saveChange("/api/records", { operation: "ARCHIVE", recordId: record.id, reason }, {
      saving: "Archiving regulated record…",
      success: `Record ${record.recordNumber} archived with retention and audit evidence.`,
      failure: "Record could not be archived.",
    })) closeRecordActions();
  }

  async function exportRecord(record: QualityRecord, reason: string) {
    operationInProgress.current = true;
    setPending("Preparing verified record export…");
    setNotice("");
    setError("");
    try {
      const response = await fetch(`/api/records/${record.id}/export`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        setError(typeof body?.error === "string" ? body.error : "Record could not be exported.");
        return;
      }
      const disposition = response.headers.get("content-disposition") ?? "";
      if (!disposition.startsWith("attachment;") || !response.headers.has("x-content-sha256")) {
        throw new Error("Verified attachment response missing.");
      }
      const blob = await response.blob();
      const filename = disposition.match(/filename="([^"]+)"/)?.[1] || `${record.recordNumber}-export`;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      try {
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
      } finally {
        link.remove();
        URL.revokeObjectURL(url);
      }
      closeRecordActions();
      setNotice(`Verified export for record ${record.recordNumber} sent to the browser for download.`);
    } catch {
      setError("The download could not be confirmed. Check your browser downloads before retrying.");
    } finally {
      operationInProgress.current = false;
      setPending("");
    }
  }

  async function exportRegister(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!canExport||actionsDisabled||filtersEdited||operationInProgress.current)return;
    const reason=String(new FormData(event.currentTarget).get("reason")??"").trim();
    if(!reason){setError("Enter an export reason.");return;}
    operationInProgress.current=true;setPending("Preparing audited register export…");setError("");setNotice("");
    try {
      const response=await fetch("/api/records/register",{method:"POST",credentials:"same-origin",headers:{"content-type":"application/json"},body:JSON.stringify({...scope,reason})});
      if(!response.ok){const body=await response.json().catch(()=>null);setError(body?.error??"Record register export unavailable.");return;}
      if(!response.headers.get("content-disposition")?.startsWith("attachment;")||!response.headers.has("x-content-sha256"))throw new Error("Verified attachment response missing.");
      const url=URL.createObjectURL(await response.blob());
      const link=document.createElement("a");
      try{link.href=url;link.download="trace-qms-record-register.csv";document.body.appendChild(link);link.click();}
      finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
      setExportOpen(false);setNotice("Audited register CSV sent to the browser for download.");
    }catch{setError("The download could not be confirmed. Check browser downloads before retrying.");}
    finally{operationInProgress.current=false;setPending("");}
  }

  const activeTypes = types.filter((type) => type.active);
  const sections = [
    { id: "library" as const, label: "Record library", description: "Search, browse, and act on governed regulated records.", visible: true },
    { id: "create" as const, label: "Create record", description: "Create a tenant-scoped record from an approved record type.", visible: canCreate },
    { id: "types" as const, label: "Record types", description: "Configure governed record types used for record creation.", visible: canConfigureTypes },
  ].filter((item) => item.visible);

  return <section className="workspace-section" aria-labelledby="record-management-heading">
    <div className="section-heading"><div><p className="eyebrow">Regulated records</p><h2 id="record-management-heading">Record management</h2></div></div>
    <nav className="module-subnav" aria-label="Record management sections">
      {sections.map((item) => <button key={item.id} type="button" className={section === item.id ? "active" : ""} disabled={busy} onClick={() => { setSection(item.id); setManagedRecordId(""); setRecordAction(""); setError(""); }}><strong>{item.label}</strong><span>{item.description}</span></button>)}
    </nav>
    <div role="status">{pending || (loading ? "Loading regulated records…" : notice)}</div>
    {error && !showActionError && <p role="alert">{error}</p>}
    {loadError && !refreshRequired && (
      <div><p role="alert">Some record information could not be loaded.</p><button type="button" onClick={retryLoad}>Retry loading records</button></div>
    )}

    {section === "library" && <div className="module-section-stack">
      <div className="section-heading"><h3 ref={libraryHeading} tabIndex={-1}>Record library</h3></div>
      {appliedFilters.recordId&&<div className="notice" role="status"><strong>Linked quality record</strong><p>Showing the exact record from your report. Clear filters to browse the full register.</p></div>}
      <form className="admin-form" onSubmit={event=>{event.preventDefault();changeRegister({...draftFilters,query:draftFilters.query.trim()},1);}}>
        <label>Search records<input type="search" maxLength={200} value={draftFilters.query} disabled={busy} onChange={event=>setDraftFilters({...draftFilters,query:event.target.value})} placeholder="Number, title, or type"/></label>
        <label>Record status<select value={draftFilters.status} disabled={busy} onChange={event=>setDraftFilters({...draftFilters,status:event.target.value as RegisterFilters["status"]})}>
          <option value="ALL">All statuses</option><option value="ACTIVE">Active</option><option value="ARCHIVED">Archived</option>
        </select></label>
        <label>Retention observation<select value={draftFilters.retention} disabled={busy} onChange={event=>setDraftFilters({...draftFilters,retention:event.target.value as RegisterFilters["retention"]})}>
          <option value="ALL">All retention states</option>{Object.entries(retentionLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>Record type<select value={draftFilters.recordTypeId} disabled={busy} onChange={event=>setDraftFilters({...draftFilters,recordTypeId:event.target.value})}>
          <option value="">All types</option>{types.map(type=><option key={type.id} value={type.id}>{type.code} · {type.name}</option>)}
        </select></label>
        <label>Occurred from (UTC)<input type="date" value={draftFilters.start} max={draftFilters.end||undefined} disabled={busy} onChange={event=>setDraftFilters({...draftFilters,start:event.target.value})}/></label>
        <label>Occurred through (UTC)<input type="date" value={draftFilters.end} min={draftFilters.start||undefined} disabled={busy} onChange={event=>setDraftFilters({...draftFilters,end:event.target.value})}/></label>
        <button type="submit" disabled={busy||loading}>Apply filters</button>
        <button type="button" disabled={busy||loading} onClick={()=>{setDraftFilters(emptyFilters);changeRegister(emptyFilters,1);}}>Clear filters</button>
      </form>
      {!loading&&!loadError&&<p role="status">{total} matching records · Page {page} of {Math.min(1000000,Math.max(1,Math.ceil(total/50)))}{filtersEdited?" · Apply edited filters to update results and export.":""}</p>}
      {observedAt&&!loading&&!loadError&&<p>Retention observed {new Date(observedAt).toLocaleString(undefined,{timeZone:"UTC"})} UTC. A policy date does not authorize archival or disposal; the server rechecks current holds and policies.</p>}
      {canExport&&<div className="module-action-row"><button type="button" disabled={actionsDisabled||filtersEdited} onClick={()=>{setExportOpen(!exportOpen);setManagedRecordId("");setRecordAction("");setError("");}}>{exportOpen?"Cancel register export":"Export matching register CSV"}</button></div>}
      {exportOpen&&canExport&&<form className="admin-form" onSubmit={exportRegister}>
        <p>Export all matching record metadata, not the underlying files. The export is audited.</p>
        <label>Reason for the audit record<textarea name="reason" required maxLength={500} disabled={actionsDisabled}/></label>
        <button type="submit" disabled={actionsDisabled||filtersEdited}>Download register CSV</button>
      </form>}
      <div className="table-wrap"><table>
        <thead><tr><th>Record</th><th>Title</th><th>Type</th><th>Status</th><th>Retention</th><th>Occurred</th><th>Created</th>{(canArchive || canExport || canManageRetention) && <th>Actions</th>}</tr></thead>
        <tbody>
          {visibleRecords.map(record => {
            const type = typeById.get(record.recordTypeId);
            const mayArchive = canArchive && record.status === "ACTIVE" && !retentionBlock(record.retentionState);
            const mayExport = canExport && Boolean(record.fileId);
            const open = (mayArchive || mayExport || canManageRetention) && managedRecordId === record.id;
            const actionsId = `record-actions-${record.id}`;
            return <Fragment key={record.id}>
              <tr>
                <th scope="row">{record.recordNumber}</th>
                <td>{record.title}</td>
                <td>{type ? `${type.code} · ${type.name}` : record.recordTypeId}</td>
                <td>{record.status === "ACTIVE" ? "Active" : "Archived"}</td>
                <td><strong>{retentionLabels[record.retentionState]}</strong><div>{record.activeHoldCount} active hold(s) · {record.retentionPolicyCount} matching policy/policies</div>
                  {record.retentionEligibleAt&&<div>Policy date: {new Date(record.retentionEligibleAt).toLocaleString(undefined,{timeZone:"UTC"})} UTC</div>}</td>
                <td>{record.occurredAt ? new Date(record.occurredAt).toLocaleString() : "—"}</td>
                <td>{new Date(record.createdAt).toLocaleString()}</td>
                {(canArchive || canExport || canManageRetention) && <td>{mayArchive || mayExport || canManageRetention ? <button type="button"
                  aria-label={`Manage record ${record.recordNumber}`} aria-expanded={open} aria-controls={open ? actionsId : undefined}
                  disabled={actionsDisabled} onClick={event => {
                    setError("");
                    if (open) {
                      closeRecordActions();
                      return;
                    }
                    manageButton.current = event.currentTarget;
                    setManagedRecordId(record.id);
                    setRecordAction("");
                  }}>Manage</button> : "—"}</td>}
              </tr>
              {open && <tr id={actionsId}><td colSpan={8}>
                {(mayArchive||mayExport)&&<form className="admin-form" aria-label={`Actions for record ${record.recordNumber}`}
                  onSubmit={event => void submitRecordAction(event, record)}>
                  <label>Action<select value={recordAction} disabled={actionsDisabled}
                    onChange={event => { setRecordAction(event.target.value as typeof recordAction); setError(""); }}>
                    <option value="">Choose an action</option>
                    {mayExport && <option value="export">Export exact file</option>}
                    {mayArchive && <option value="archive">Archive record</option>}
                  </select></label>
                  {recordAction && <>
                    <label>Reason for the audit record
                      <textarea key={recordAction} name="reason" maxLength={recordAction === "export" ? 500 : 1000}
                        required rows={2} disabled={actionsDisabled} />
                    </label>
                    <button type="submit" disabled={actionsDisabled || (recordAction === "export" ? !mayExport : !mayArchive)}>
                      {recordAction === "export" ? "Export exact file" : "Archive record"}
                    </button>
                  </>}
                </form>}
                {canManageRetention&&<RecordRetentionPanel key={record.id} recordId={record.id} disabled={actionsDisabled}
                  onChange={operation=>saveChange("/api/records/"+record.id+"/retention",operation,{
                    saving:"Saving legal hold change…",success:operation.operation==="CREATE_HOLD"?"Legal hold placed with audit evidence.":"Selected legal hold released with audit evidence.",
                    failure:"Legal hold change could not be confirmed.",
                  })}/>}
                {error && <p role="alert">{error}</p>}
              </td></tr>}
            </Fragment>;
          })}
          {!loading && !loadError && !visibleRecords.length && <tr><td colSpan={canArchive || canExport || canManageRetention ? 8 : 7}>
            {appliedFilters.recordId?"The linked record is unavailable or does not match the applied filters.":page>1?"No records on this page. Return to the previous page.":"No regulated records match the applied filters."}
          </td></tr>}
        </tbody>
      </table></div>
      {!loadError&&<div className="module-action-row">
        <button type="button" disabled={busy||loading||page<=1} onClick={()=>changeRegister(appliedFilters,page-1)}>Previous page</button>
        <button type="button" disabled={busy||loading||!hasMore||page>=1000000} onClick={()=>changeRegister(appliedFilters,page+1)}>Next page</button>
        <button type="button" disabled={busy||loading} onClick={retryLoad}>Refresh register</button>
      </div>}
    </div>}

    {section === "create" && canCreate && <div className="module-section-stack"><div className="section-heading"><div><h3>Create record</h3><p>Create a governed record using an active approved record type.</p></div></div>{!loading && !loadError && !activeTypes.length && <p>Configure an active record type before creating a regulated record.</p>}<form onSubmit={createRecord} className="admin-form">
      <label>Record type<select name="recordTypeId" disabled={actionsDisabled} defaultValue="" required><option value="" disabled>Select a record type</option>{activeTypes.map((type) => <option key={type.id} value={type.id}>{type.code} · {type.name}</option>)}</select></label>
      <label>Record number<input name="recordNumber" disabled={actionsDisabled} maxLength={120} required /></label><label>Title<input name="title" disabled={actionsDisabled} maxLength={300} required /></label><label>Occurred at<input name="occurredAt" disabled={actionsDisabled} type="datetime-local" /></label>
      <GovernedEvidenceFilePicker
        domain="records"
        key={pickerVersion}
        disabled={actionsDisabled || !activeTypes.length}
        onAttachmentPendingChange={setAttachmentPending}
      />
      <button type="submit" disabled={actionsDisabled || attachmentPending || !activeTypes.length}>Create regulated record</button>
    </form></div>}

    {section === "types" && canConfigureTypes && <div className="module-section-stack"><div className="section-heading"><div><h3>Record types</h3><p>Configure the governed types available for future regulated records.</p></div></div><form onSubmit={createType} className="admin-form">
      <label>Record type code<input name="code" disabled={actionsDisabled} maxLength={40} required /></label><label>Record type name<input name="name" disabled={actionsDisabled} maxLength={200} required /></label><label>Description<textarea name="description" disabled={actionsDisabled} maxLength={1000} /></label><button type="submit" disabled={actionsDisabled}>Create governed record type</button>
    </form></div>}
  </section>;
}
