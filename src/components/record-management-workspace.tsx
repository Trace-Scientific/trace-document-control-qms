"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { loadWorkspaceRecords, submitWorkspaceChange } from "@/lib/workspace-submission";
import { GovernedEvidenceFilePicker } from "./governed-evidence-file-picker";

type RecordType = { id: string; code: string; name: string; description: string | null; active: boolean };
type QualityRecord = { id: string; recordTypeId: string; recordNumber: string; title: string; status: "ACTIVE" | "ARCHIVED"; occurredAt: string | null; fileId: string | null; createdAt: string };
type Section = "library" | "create" | "types";

export function RecordManagementWorkspace({ canCreate, canArchive, canExport, canConfigureTypes }: { canCreate: boolean; canArchive: boolean; canExport: boolean; canConfigureTypes: boolean }) {
  const [types, setTypes] = useState<RecordType[]>([]);
  const [records, setRecords] = useState<QualityRecord[]>([]);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<QualityRecord["status"] | "ALL">("ALL");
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
    loadWorkspaceRecords<QualityRecord>("/api/records", signal),
  ]).then(([recordTypes, recordList]) => {
    if (signal?.aborted) return false;
    if (recordTypes.status === "fulfilled") setTypes(recordTypes.value);
    if (recordList.status === "fulfilled") setRecords(recordList.value);
    const loaded = recordTypes.status === "fulfilled" && recordList.status === "fulfilled";
    setLoadError(!loaded);
    setLoading(false);
    return loaded;
  }), []);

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
  const visibleRecords = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return records.filter((record) => {
      if (statusFilter !== "ALL" && record.status !== statusFilter) return false;
      if (!normalized) return true;
      const type = typeById.get(record.recordTypeId);
      return [record.recordNumber, record.title, record.status, type?.code ?? "", type?.name ?? ""].some((value) => value.toLowerCase().includes(normalized));
    });
  }, [query, records, statusFilter, typeById]);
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
    if (!canArchive || record.status !== "ACTIVE") return;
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
      <div className="admin-form">
        <label>Search records<input type="search" value={query} onChange={event => setQuery(event.target.value)}
          placeholder="Number, title, or type" /></label>
        <label>Record status<select value={statusFilter} onChange={event => setStatusFilter(event.target.value as typeof statusFilter)}>
          <option value="ALL">All statuses</option>
          <option value="ACTIVE">Active</option>
          <option value="ARCHIVED">Archived</option>
        </select></label>
      </div>
      <div className="table-wrap"><table>
        <thead><tr><th>Record</th><th>Title</th><th>Type</th><th>Status</th><th>Occurred</th><th>Created</th>{(canArchive || canExport) && <th>Actions</th>}</tr></thead>
        <tbody>
          {visibleRecords.map(record => {
            const type = typeById.get(record.recordTypeId);
            const mayArchive = canArchive && record.status === "ACTIVE";
            const mayExport = canExport && Boolean(record.fileId);
            const open = (mayArchive || mayExport) && managedRecordId === record.id;
            const actionsId = `record-actions-${record.id}`;
            return <Fragment key={record.id}>
              <tr>
                <th scope="row">{record.recordNumber}</th>
                <td>{record.title}</td>
                <td>{type ? `${type.code} · ${type.name}` : record.recordTypeId}</td>
                <td>{record.status === "ACTIVE" ? "Active" : "Archived"}</td>
                <td>{record.occurredAt ? new Date(record.occurredAt).toLocaleString() : "—"}</td>
                <td>{new Date(record.createdAt).toLocaleString()}</td>
                {(canArchive || canExport) && <td>{mayArchive || mayExport ? <button type="button"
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
              {open && <tr id={actionsId}><td colSpan={7}>
                <form className="admin-form" aria-label={`Actions for record ${record.recordNumber}`}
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
                </form>
                {error && <p role="alert">{error}</p>}
              </td></tr>}
            </Fragment>;
          })}
          {!loading && !loadError && !visibleRecords.length && <tr><td colSpan={canArchive || canExport ? 7 : 6}>
            {records.length ? "No records match the current filters." : "No regulated records have been created."}
          </td></tr>}
        </tbody>
      </table></div>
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
