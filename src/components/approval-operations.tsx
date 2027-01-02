"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ApprovalAssignmentOption, ApprovalAssignmentTask } from "@/lib/documents/approval-assignment";
import { approvalNeedsAttention, replacementApprovers, selectApprovalTasks, type ApprovalQueueFilter } from "@/lib/documents/review-queue-search";

type Queue = { tasks: ApprovalAssignmentTask[]; approvers: ApprovalAssignmentOption[]; assigningUserId: string };

export function ApprovalOperations({ onOpenDocument, documentLoading, canReadDocuments }: {
  onOpenDocument: (versionId: string) => void; documentLoading: boolean; canReadDocuments: boolean;
}) {
  const [queue, setQueue] = useState<Queue | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ApprovalQueueFilter>("attention");
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const saving = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/documents/approval-assignment", { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(async response => {
        const body = await response.json().catch(() => null);
        if (!response.ok || !Array.isArray(body?.data?.tasks) || !Array.isArray(body?.data?.approvers) || typeof body.data.assigningUserId !== "string")
          throw new Error(response.status === 403 ? "Approval assignment requires review-management access." : body?.error || "Unable to load approval assignments.");
        if (controller.signal.aborted) return;
        setQueue(body.data);
        setLoadError("");
      }).catch(reason => {
        if (controller.signal.aborted) return;
        setQueue(null);
        setLoadError(reason instanceof Error ? reason.message : "Unable to load approval assignments.");
      });
    return () => controller.abort();
  }, [revision]);

  useEffect(() => {
    if (selectedTaskId) heading.current?.focus();
  }, [selectedTaskId]);

  function refresh() {
    setQueue(null);
    setSelectedTaskId("");
    setLoadError("");
    setRevision(value => value + 1);
  }
  const approverIds = new Set(queue?.approvers.map(a => a.id));
  const approverNames = new Map(queue?.approvers.map(a => [a.id, a.name]));
  const tasks = queue ? selectApprovalTasks(queue.tasks, approverIds, search, filter) : [];
  const attentionCount = queue?.tasks.filter(task => approvalNeedsAttention(task, approverIds)).length ?? 0;
  const selectedTask = tasks.find(task => task.id === selectedTaskId);
  const options = queue && selectedTask ? replacementApprovers(queue.approvers, selectedTask, queue.assigningUserId) : [];

  async function assign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current || !selectedTask) return;
    const form = new FormData(event.currentTarget);
    const approverUserId = String(form.get("approverUserId") ?? "");
    const reason = String(form.get("reason") ?? "").trim();
    if (!options.some(option => option.id === approverUserId) || !reason) return;
    saving.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    const unconfirmed = "Assignment outcome could not be confirmed. Check the refreshed current approver before trying again.";
    try {
      const response = await fetch("/api/documents/approval-assignment", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          workflowTaskId: selectedTask.id, approverUserId, reason,
          expectedAssigneeUserId: selectedTask.assigneeUserId,
          expectedAssignmentRevision: selectedTask.assignmentRevision,
        }),
      });
      const body = await response.json().catch(() => null);
      if (response.status === 409) {
        setNotice(body?.error || "Assignment changed; review the refreshed queue.");
        setFilter("all");
        refresh();
        return;
      }
      if (!response.ok && response.status >= 400 && response.status < 500 && response.status !== 408) {
        setError(body?.error || "The approval assignment could not be completed.");
        return;
      }
      if (!response.ok || body?.data?.assigned !== true) throw new Error(unconfirmed);
      setNotice(`${selectedTask.documentNumber} assigned to ${approverNames.get(approverUserId)}. Audit and notification queued.`);
      refresh();
    } catch {
      setNotice(unconfirmed);
      setFilter("all");
      refresh();
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return <div className="admin-section-stack">
    <div className="section-heading">
      <div><h3>Approval assignments</h3><p>Assign an eligible final approver after required review stages.</p></div>
      <button type="button" className="secondary-button" disabled={busy || (!queue && !loadError)} onClick={() => { setNotice(""); setError(""); refresh(); }}>Refresh assignments</button>
    </div>
    {notice && <p role="status">{notice}</p>}
    {loadError && <div className="detail-error" role="alert">{loadError}</div>}
    {!queue && !loadError && <p role="status">Loading approval assignments…</p>}
    {queue && <>
      <div className="review-queue-filters">
        <label>Find a document<input type="search" value={search} disabled={busy} placeholder="Search title, document number, or revision"
          onChange={event => { setSearch(event.target.value); setSelectedTaskId(""); setError(""); }} /></label>
        <label>Assignment status<select value={filter} disabled={busy} onChange={event => {
          setFilter(event.target.value as ApprovalQueueFilter); setSelectedTaskId(""); setError("");
        }}>
          <option value="attention">Needs eligible approver ({attentionCount})</option>
          <option value="assigned">Assigned ({queue.tasks.length - attentionCount})</option>
          <option value="all">All active approvals ({queue.tasks.length})</option>
        </select></label>
      </div>
      <div className="table-wrap periodic-review-table"><table>
        <thead><tr><th>Document</th><th>Version</th><th>Current approver</th><th>Action</th></tr></thead>
        <tbody>{tasks.map(task => <tr key={task.id}>
          <td>{canReadDocuments ? <button type="button" className="document-link" disabled={busy || documentLoading} onClick={() => onOpenDocument(task.documentVersionId)}>{task.title}</button> : <strong>{task.title}</strong>}<span>{task.documentNumber}</span></td>
          <td>v{task.revisionLabel}</td>
          <td>{!task.assigneeUserId ? "Unassigned" : approvalNeedsAttention(task, approverIds) ? "Assigned · approver unavailable" : approverNames.get(task.assigneeUserId)}</td>
          <td><button type="button" disabled={busy} aria-expanded={selectedTask?.id === task.id} onClick={() => {
            setSelectedTaskId(selectedTaskId === task.id ? "" : task.id); setError("");
          }}>{selectedTask?.id === task.id ? "Hide form" : task.assigneeUserId ? "Reassign approver" : "Assign approver"}</button></td>
        </tr>)}</tbody>
      </table>{!tasks.length && <div className="empty-state"><strong>{queue.tasks.length ? "No matching approval tasks" : "No active approval tasks"}</strong>
        {queue.tasks.length > 0 && <span>Change the search or assignment status to review other tasks.</span>}</div>}</div>
      {selectedTask && <form className="approval-box admin-form" key={selectedTask.id} aria-labelledby="approval-assignment-form-heading" onSubmit={assign}>
        <h4 id="approval-assignment-form-heading" ref={heading} tabIndex={-1}>{selectedTask.assigneeUserId ? "Reassign" : "Assign"} final approver · {selectedTask.documentNumber} v{selectedTask.revisionLabel}</h4>
        <label>Final approver<select name="approverUserId" disabled={busy || !options.length} required defaultValue="">
          <option value="" disabled>{options.length ? "Select an eligible approver" : "No other eligible approvers"}</option>
          {options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}</select></label>
        <label>Controlled reason<textarea disabled={busy} name="reason" required maxLength={4000} rows={2} /></label>
        <button className="primary-button" type="submit" disabled={busy || !options.length}>{busy ? "Saving assignment…" : "Save assignment"}</button>
        {error && <p role="alert">{error}</p>}
      </form>}
    </>}
  </div>;
}
