"use client";

import { useState, type FormEvent } from "react";
import { nextQualityEventStatus, type QualityEventStatus } from "@/lib/quality/events";
import { getLifecycleAssignmentChanges } from "@/lib/quality/lifecycle-assignment";
import type { QualityEventWorkspaceData } from "@/lib/quality/event-workspace";
import { QualityEventOriginalReport } from "./quality-event-original-report";
import { QualityEventLifecycleHistory } from "./quality-event-lifecycle-history";

export type LifecycleSave = { reason: string; expectedLifecycleRevision: number; status?: QualityEventStatus; ownerUserId?: string | null; dueAt?: string | null };

export function QualityEventLifecyclePanel({ snapshot, canManage, blocked, advanceRequested, navigationRevision, onSave }: {
  snapshot: QualityEventWorkspaceData; canManage: boolean; blocked: boolean; advanceRequested: boolean; navigationRevision: number;
  onSave: (payload: LifecycleSave) => Promise<boolean>;
}) {
  const { event, owners, lifecycleRevision } = snapshot;
  const [reason, setReason] = useState("");
  const [draft, setDraft] = useState<{ ownerUserId?: string | null; dueAt?: string | null }>({});
  const [statusChoice, setStatusChoice] = useState<{status:QualityEventStatus;revision:number} | null>(null);
  const nextStatus = nextQualityEventStatus(event.status);
  const status = advanceRequested && nextStatus && statusChoice?.revision !== navigationRevision ? nextStatus : statusChoice?.status ?? event.status;
  const changes = getLifecycleAssignmentChanges(event, draft);
  const statusChanged = status !== event.status;
  const selectedOwner = draft.ownerUserId === undefined ? event.ownerUserId ?? "" : draft.ownerUserId ?? "";
  const selectedDue = draft.dueAt === undefined ? event.dueAt?.slice(0, 10) ?? "" : draft.dueAt ?? "";
  const editable = canManage && event.status !== "CLOSED";
  const changed = statusChanged || Object.keys(changes).length > 0;
  const label = owners.find(owner => owner.id === event.ownerUserId);
  const currentOwner = event.ownerUserId ? label ? `${label.firstName} ${label.lastName}` : event.ownerName || "Assigned user" : "Unassigned";

  async function save(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    if (!editable || blocked || !changed || !reason.trim()) return;
    if (await onSave({ ...changes, ...(statusChanged ? { status } : {}), reason, expectedLifecycleRevision: lifecycleRevision })) {
      setDraft({}); setReason(""); setStatusChoice(null);
    }
  }

  return <div className="module-section-stack">
    <dl className="quality-record-details">
      <dt>Current owner</dt><dd>{currentOwner}</dd>
      <dt>Current due date (UTC)</dt><dd>{event.dueAt?.slice(0, 10) ?? "No due date"}</dd>
    </dl>
    {editable ? <form onSubmit={save} className="admin-form" aria-label="Update event status and assignment">
      {nextStatus && <label>Status<select value={status} disabled={blocked} onChange={e => setStatusChoice({status:e.target.value as QualityEventStatus,revision:navigationRevision})}>
        <option value={event.status}>Keep {event.status.replaceAll("_", " ").toLowerCase()}</option>
        <option value={nextStatus}>Advance to {nextStatus.replaceAll("_", " ").toLowerCase()}</option>
      </select></label>}
      <label>Owner<select value={selectedOwner} disabled={blocked} onChange={e => setDraft(d => ({ ...d, ownerUserId: e.target.value || null }))}>
        <option value="">Unassigned</option>
        {event.ownerUserId && !owners.some(o => o.id === event.ownerUserId) && <option value={event.ownerUserId} disabled>Current owner (unavailable for assignment)</option>}
        {owners.map(o => <option key={o.id} value={o.id}>{o.firstName} {o.lastName} · {o.email}</option>)}
      </select></label>
      <label>Due date (UTC)<input type="date" value={selectedDue} disabled={blocked} onChange={e => setDraft(d => ({ ...d, dueAt: e.target.value || null }))}/></label>
      <label>Reason for the selected changes<textarea required maxLength={1000} rows={3} value={reason} disabled={blocked} onChange={e => setReason(e.target.value)}/></label>
      <button type="submit" disabled={blocked || !changed || !reason.trim()}>Save lifecycle changes</button>
    </form> : <p>{event.status === "CLOSED" ? "This quality event is closed." : "You have read-only access to this event."}</p>}
    <details className="workspace-disclosure">
      <summary>Original event report</summary>
      <div className="workspace-disclosure-content"><QualityEventOriginalReport report={snapshot.intake}/></div>
    </details>
    <details className="workspace-disclosure">
      <summary>Lifecycle history · {snapshot.lifecycle.length} changes</summary>
      <div className="workspace-disclosure-content"><QualityEventLifecycleHistory changes={snapshot.lifecycle}/></div>
    </details>
  </div>;
}
