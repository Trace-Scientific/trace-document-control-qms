"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { AudienceReference, AudienceOption, DistributionOptions, DistributionPreview, DistributionReceipt } from "@/lib/acknowledgments/audience-distribution";
import { distributionDueAt, localDeadlineInDays, submitPreviewedDistribution } from "@/lib/acknowledgments/distribution-submission";

const endpoint = "/api/documents/acknowledgment-distribution";
const keyFor = (a: AudienceReference) => `${a.type}:${a.id}`;
const labels = { ROLE: "Role", SITE: "Site", DEPARTMENT: "Department" };
type Draft = { versionId: string; audiences: AudienceReference[]; dueAt: string };
type Confirmation = Draft & { operation: "ASSIGN"; previewDigest: string; submissionId: string };

function validOptions(data: unknown): data is DistributionOptions {
  const value = data as Partial<DistributionOptions> | null;
  return Boolean(value && Array.isArray(value.documents) && Array.isArray(value.audiences) && Array.isArray(value.recentReceipts));
}

export function AcknowledgmentDistribution({ fixedVersionId }: { fixedVersionId?: string } = {}) {
  const id = useId();
  const launcher = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const processing = useRef(false);
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<DistributionOptions | null>(null);
  const [versionId, setVersionId] = useState("");
  const [selected, setSelected] = useState<AudienceReference[]>([]);
  const [search, setSearch] = useState("");
  const [documentSearch, setDocumentSearch] = useState("");
  const [type, setType] = useState<AudienceOption["type"] | "ALL">("ALL");
  const [dueDate, setDueDate] = useState("");
  const [preview, setPreview] = useState<{ draft: Draft; result: DistributionPreview } | null>(null);
  const [pending, setPending] = useState<Confirmation | null>(null);
  const [receipt, setReceipt] = useState<DistributionReceipt | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (open && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [open]);

  function invalidate() {
    setPreview(null);
    setReceipt(null);
    setError("");
  }

  async function loadOptions(verify?: Confirmation) {
    try {
      const response = await fetch(endpoint, { credentials: "same-origin", cache: "no-store" });
      const body = await response.json().catch(() => null);
      if (!response.ok || !validOptions(body?.data)) {
        return response.status === 403 ? "Acknowledgment distribution requires document-distribution access." : "Distribution options could not be loaded.";
      }
      setOptions(body.data);
      if (verify) {
        const saved = body.data.recentReceipts.find((entry: DistributionReceipt) => entry.submissionId === verify.submissionId);
        if (saved) {
          setReceipt(saved);
          setPending(null);
          setPreview(null);
        } else return "No matching receipt in your recent history yet. Confirm the identical request again to recover its result.";
      } else {
        // A targeted launcher never falls back to a different revision.
        setVersionId(current => fixedVersionId ?? current);
        if (fixedVersionId && !body.data.documents.some((doc: DistributionOptions["documents"][number]) => doc.versionId === fixedVersionId))
          return "The selected revision is no longer effective. Close this panel and return to the document.";
      }
      return "";
    } catch { return "Unable to reach the server. Check your connection and try again."; }
  }

  async function openPanel() {
    if (processing.current) return;
    processing.current = true;
    setOpen(true); setOptions(null); setVersionId(fixedVersionId ?? ""); setSelected([]);
    setDocumentSearch(""); setSearch(""); setType("ALL"); setDueDate(""); setPreview(null); setPending(null); setReceipt(null); setError("");
    setBusy("Loading distribution options…");
    try { setError(await loadOptions()); } finally { processing.current = false; setBusy(""); }
  }

  async function refresh() {
    if (processing.current) return;
    processing.current = true; setBusy("Checking distribution options and receipts…"); setError("");
    try {
      if (!pending) setPreview(null);
      setError(await loadOptions(pending ?? undefined));
    } finally { processing.current = false; setBusy(""); }
  }

  function closePanel() {
    if (busy) return;
    if (pending && !window.confirm("The distribution result is not confirmed. You can review recent recorded receipts when reopening. Close this request?")) return;
    dialog.current?.close();
  }

  const visibleDocuments = (options?.documents ?? []).filter(doc =>
    doc.versionId === versionId || `${doc.documentNumber} ${doc.title} v${doc.revisionLabel}`.toLowerCase().includes(documentSearch.trim().toLowerCase()));
  const document = options?.documents.find(doc => doc.versionId === versionId);
  const selectedKeys = new Set(selected.map(keyFor));
  const audienceOptions = options?.audiences ?? [];
  const visibleAudiences = audienceOptions.filter(a => (type === "ALL" || a.type === type) &&
    `${a.name} ${labels[a.type]}`.toLowerCase().includes(search.trim().toLowerCase()));
  const selectedUnavailable = selected.filter(a => !audienceOptions.some(option => keyFor(option) === keyFor(a) && option.memberCount > 0));
  const locked = Boolean(busy || pending);

  function toggle(audience: AudienceReference) {
    if (locked) return;
    const key = keyFor(audience);
    if (selectedKeys.has(key)) setSelected(items => items.filter(item => keyFor(item) !== key));
    else if (selected.length < 20) setSelected(items => [...items, { type: audience.type, id: audience.id }]);
    invalidate();
  }

  async function previewAssignments(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (processing.current || pending || !document || !selected.length || selectedUnavailable.length) return;
    const dueAt = distributionDueAt(dueDate);
    if (!dueAt || Date.parse(dueAt) <= Date.now()) { setError("Enter a future due date."); return; }
    const draft: Draft = { versionId, audiences: selected, dueAt };
    processing.current = true; setBusy("Calculating eligible recipients…"); invalidate();
    try {
      const response = await fetch(endpoint, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ operation: "PREVIEW", ...draft }) });
      const body = await response.json().catch(() => null);
      const data = body?.data;
      if (!response.ok || data?.document?.versionId !== versionId || typeof data.previewDigest !== "string" ||
          !Number.isSafeInteger(data.newAssignments) || !Number.isSafeInteger(data.uniqueRecipients)) {
        setError(body?.error || "The distribution preview could not be calculated."); return;
      }
      setPreview({ draft, result: data });
    } catch { setError("The distribution preview could not be loaded."); }
    finally { processing.current = false; setBusy(""); }
  }

  async function confirm(request: Confirmation) {
    if (processing.current) return;
    processing.current = true; setPending(request); setBusy("Confirming assignments…"); setError("");
    try {
      const result = await submitPreviewedDistribution(endpoint, request);
      if (result.status === "rejected") {
        setError(result.message);
        // Authentication/authorization or throttling during recovery does not
        // confirm the earlier uncertain request. Preserve its exact identity.
        if (!pending || ![401, 403, 429].includes(result.httpStatus)) {
          setPending(null); setPreview(null);
        }
        return;
      }
      if (result.status === "unconfirmed") {
        setError("The outcome is not confirmed. Check recent receipts or retry this exact request; do not create a new distribution."); return;
      }
      setReceipt(result.receipt); setPending(null); setPreview(null);
      const refreshError = await loadOptions();
      if (refreshError) setError(`Assignment recorded. ${refreshError}`);
    } finally { processing.current = false; setBusy(""); }
  }

  return <>
    <button ref={launcher} type="button" className="secondary-button" onClick={() => void openPanel()}>
      {fixedVersionId ? "Distribute acknowledgments for this revision" : "Acknowledgment distribution"}
    </button>
    {open && <dialog ref={dialog} className="modal detail-modal acknowledgment-dialog" aria-labelledby={id}
      onCancel={event => { event.preventDefault(); closePanel(); }} onClose={() => { setOpen(false); launcher.current?.focus(); }}>
      <div className="modal-head">
        <div><h2 id={id}>Acknowledgment distribution</h2><p>Assign an exact effective document to one or more eligible audiences.</p></div>
        <button type="button" aria-label="Close acknowledgment distribution" disabled={Boolean(busy)} onClick={closePanel}>×</button>
      </div>
      <div className="detail-body admin-section-stack">
        {busy && <p role="status">{busy}</p>}
        {error && <p className="detail-error" role="alert">{error}</p>}
        {receipt && <div className="notice" role="status"><strong>{receipt.created} assignment{receipt.created === 1 ? "" : "s"} recorded for {receipt.document.documentNumber} v{receipt.document.revisionLabel}.</strong>
          <p>{receipt.skippedExisting} already assigned. {receipt.replayed ? "Confirmed from saved history; no new assignments were created by the retry." : "Existing assignments and their deadlines were preserved."}</p></div>}
        {pending && <div className="approval-box">
          <strong>Unconfirmed distribution</strong><p>Reference: {pending.submissionId}</p>
          <div className="form-actions"><button type="button" className="secondary-button" disabled={Boolean(busy)} onClick={() => void refresh()}>Check recent receipts</button>
          <button type="button" disabled={Boolean(busy)} onClick={() => void confirm(pending)}>Retry exact confirmation</button></div>
        </div>}
        {!options && !busy && <button type="button" className="secondary-button" onClick={() => void refresh()}>Retry loading options</button>}
        {options && <>
          <form className="admin-form approval-box" onSubmit={previewAssignments}>
            {fixedVersionId ? <div><strong>Selected effective revision</strong><p>{document ? `${document.documentNumber} · v${document.revisionLabel} · ${document.title}` : "Revision unavailable"}</p></div> : <>
              <label>Find a document<input type="search" value={documentSearch} disabled={locked} placeholder="Document number, title or revision" onChange={event => setDocumentSearch(event.target.value)} /></label>
              <label>Effective document<select required value={versionId} disabled={locked} onChange={event => { setVersionId(event.target.value); invalidate(); }}>
                <option value="">Select an effective version</option>
                {visibleDocuments.map(doc => <option key={doc.versionId} value={doc.versionId}>{doc.documentNumber} · v{doc.revisionLabel} · {doc.title}</option>)}
              </select></label>
            </>}
            <fieldset disabled={locked} className="admin-section-stack"><legend>Audiences ({selected.length} of 20 selected)</legend>
              <div className="review-queue-filters">
                <label>Audience type<select value={type} onChange={event => setType(event.target.value as typeof type)}><option value="ALL">All types</option>
                  {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                <label>Find an audience<input type="search" value={search} placeholder="Role, site or department" onChange={event => setSearch(event.target.value)} /></label>
              </div>
              <div className="review-list" style={{ maxHeight: "16rem", overflowY: "auto" }}>
                {visibleAudiences.map(audience => <label className="review-row" key={keyFor(audience)}>
                  <input type="checkbox" checked={selectedKeys.has(keyFor(audience))} onChange={() => toggle(audience)}
                    disabled={!selectedKeys.has(keyFor(audience)) && (audience.memberCount === 0 || selected.length >= 20)} />
                  <span><strong>{audience.name}</strong><small>{labels[audience.type]} · {audience.memberCount} eligible member{audience.memberCount === 1 ? "" : "s"}</small></span>
                </label>)}
                {!visibleAudiences.length && <p>No matching audiences.</p>}
              </div>
              {selectedUnavailable.length > 0 && <p role="alert">One or more selected audiences are no longer available. Clear the selection and choose current audiences.</p>}
              {selected.length > 0 && <button type="button" className="secondary-button" onClick={() => { setSelected([]); invalidate(); }}>Clear selected audiences</button>}
            </fieldset>
            <label>Due date and time<input required type="datetime-local" value={dueDate} disabled={locked} onChange={event => { setDueDate(event.target.value); invalidate(); }} /></label>
            <div className="form-actions">{[7, 14, 30].map(days => <button type="button" className="secondary-button" key={days} disabled={locked} onClick={() => { setDueDate(localDeadlineInDays(days)); invalidate(); }}>{days} days</button>)}</div>
            <button type="submit" className="primary-button" disabled={locked || !document || !selected.length || Boolean(selectedUnavailable.length)}>Preview assignments</button>
          </form>
          {preview && <section className="approval-box admin-section-stack" aria-label="Distribution preview">
            <h3>Review distribution</h3>
            <p><strong>{preview.result.document.documentNumber} v{preview.result.document.revisionLabel}</strong> · {preview.result.document.title}</p>
            <p>Due {new Date(preview.result.dueAt).toLocaleString()}</p>
            <ul>{preview.result.audiences.map(a => <li key={keyFor(a)}>{labels[a.type]}: {a.name} · {a.memberCount}</li>)}</ul>
            <dl><dt>Unique recipients</dt><dd>{preview.result.uniqueRecipients}</dd>
              <dt>Overlapping memberships combined</dt><dd>{preview.result.overlappingMemberships}</dd>
              <dt>Existing assignments preserved</dt><dd>{preview.result.skippedExisting}</dd>
              <dt>New assignments</dt><dd><strong>{preview.result.newAssignments}</strong></dd></dl>
            {preview.result.newAssignments === 0 ? <p role="status">All eligible recipients already have this exact revision assigned. No new assignments are needed.</p>
              : <button className="primary-button" type="button" disabled={locked} onClick={() => void confirm({
                  operation: "ASSIGN", ...preview.draft, previewDigest: preview.result.previewDigest, submissionId: crypto.randomUUID(),
                })}>Create {preview.result.newAssignments} acknowledgment assignment{preview.result.newAssignments === 1 ? "" : "s"}</button>}
          </section>}
          <details>
            <summary>My recent distribution receipts ({options.recentReceipts.length})</summary>
            <p>Latest 20 recorded distributions by this signed-in coordinator. Counts reflect the original assignment, not current completion status.</p>
            <button type="button" className="secondary-button" disabled={Boolean(busy)} onClick={() => void refresh()}>Refresh receipts</button>
            {options.recentReceipts.map(entry => <article key={entry.submissionId} className="content-card">
              <strong>{entry.document.documentNumber} v{entry.document.revisionLabel} · {entry.created} created, {entry.skippedExisting} existing</strong>
              <p>{new Date(entry.assignedAt).toLocaleString()} · {entry.audiences.map(a => `${labels[a.type]}: ${a.name}`).join(", ")}</p>
            </article>)}
          </details>
        </>}
      </div>
    </dialog>}
  </>;
}
