"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApprovalOperations } from "./approval-operations";
import { matchesReviewSearch } from "@/lib/documents/review-queue-search";

type ReviewRow = {
  id: string;
  documentVersionId: string;
  documentNumber: string;
  title: string;
  revisionLabel: string;
  dueAt: string;
  overdue: boolean;
  reviewState?: "UPCOMING" | "DUE" | "OVERDUE";
};
type DashboardPayload = {
  organizationId: string;
  capabilities: { canManageReviews: boolean; canReadDocuments: boolean; canCompletePeriodicReviews?: boolean };
  reviews: ReviewRow[];
};
type Section = "mine" | "periodic" | "overdue" | "assignments";
const sections: { id: Section; label: string }[] = [
  { id: "mine", label: "My periodic reviews" },
  { id: "periodic", label: "Organization reviews" },
  { id: "overdue", label: "Overdue" },
  { id: "assignments", label: "Approval assignments" },
];

export function ReviewQueueWorkspace({
  active,
  documentLoading,
  onOpenDocument,
}: {
  active: boolean;
  documentLoading: boolean;
  onOpenDocument: (versionId: string) => void;
}) {
  const [selectedSection, setSection] = useState<Section | null>(null);
  const [search, setSearch] = useState("");
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [error, setError] = useState("");
  const [personalRows, setPersonalRows] = useState<ReviewRow[] | null>(null);
  const [personalError, setPersonalError] = useState("");
  const [reviewId, setReviewId] = useState("");
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const submitting = useRef(false);
  const reviewHeading = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (reviewId) reviewHeading.current?.focus();
  }, [reviewId]);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    fetch("/api/workspace/dashboard", { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(async response => {
        const body = await response.json().catch(() => null);
        if (!response.ok || !body?.data) throw new Error(body?.error || "Review queue could not be loaded.");
        if (controller.signal.aborted) return;
        setData(body.data);
        setError("");
        if (!body.data.capabilities.canCompletePeriodicReviews) return;
        try {
          const response = await fetch("/api/documents/reviews?scope=mine", { cache: "no-store", signal: controller.signal });
          const body = await response.json().catch(() => null);
          if (!response.ok || !Array.isArray(body?.data)) throw new Error("Assigned reviews could not be loaded.");
          if (!controller.signal.aborted) {
            setPersonalRows(body.data);
            setPersonalError("");
          }
        } catch {
          if (!controller.signal.aborted) {
            setPersonalRows(null);
            setPersonalError("Assigned reviews could not be loaded.");
          }
        }
      }).catch(reason => {
        if (!controller.signal.aborted) {
          setData(null);
          setError(reason instanceof Error ? reason.message : "Review queue could not be loaded.");
        }
      });
    return () => controller.abort();
  }, [active, revision]);

  if (!active) return null;
  const canManage = data?.capabilities.canManageReviews ?? false;
  const canComplete = data?.capabilities.canCompletePeriodicReviews ?? false;
  const canReadDocuments = data?.capabilities.canReadDocuments ?? false;
  const section = selectedSection === "mine" && canComplete ? "mine"
    : selectedSection && selectedSection !== "mine" && canManage ? selectedSection
      : canComplete ? "mine" : "periodic";
  const overdueOnly = section === "overdue";
  const availableRows = section === "mine" ? personalRows ?? []
    : data?.reviews.filter(review => !overdueOnly || review.overdue) ?? [];
  const rows = availableRows.filter(review => matchesReviewSearch(review, search));
  const selected = section === "mine" ? rows.find(review => review.id === reviewId) : undefined;

  function refresh() {
    setData(null);
    setPersonalRows(null);
    setError("");
    setPersonalError("");
    setRevision(value => value + 1);
  }

  async function recordReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !data || !canComplete || submitting.current) return;
    const fields = new FormData(event.currentTarget);
    const comments = String(fields.get("comments") ?? "").trim();
    if (comments.length < 3) {
      setActionError("Enter at least three characters of review comments.");
      return;
    }
    submitting.current = true;
    setBusy(true);
    setNotice("");
    setActionError("");
    const uncertain = "Unable to confirm the save. Check your refreshed review list before retrying.";
    try {
      const response = await fetch("/api/documents/reviews", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ operation: "COMPLETE", organizationId: data.organizationId,
          taskId: selected.id, outcome: fields.get("outcome"), comments }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok && response.status >= 400 && response.status < 500 && response.status !== 408) {
        setActionError(body?.error ?? "The review could not be saved.");
        return;
      }
      if (!response.ok || body?.data?.completed !== true) throw new Error(uncertain);
      setReviewId("");
      setNotice(`Periodic review for ${selected.documentNumber} recorded.`);
      refresh();
    } catch {
      setReviewId("");
      setNotice(uncertain);
      refresh();
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return <section className="panel documents-panel review-queue-hub">
    <div className="panel-header"><div><h2>Review queue workspace</h2></div></div>
    <nav className="section-nav" aria-label="Review queue sections">
      {sections.filter(item => item.id === "mine" ? canComplete : canManage).map((item) => (
        <button type="button" key={item.id} className={section === item.id ? "active" : ""}
          aria-current={section === item.id ? "page" : undefined} disabled={busy} onClick={() => {
            setSection(item.id); setSearch(""); setReviewId(""); setActionError("");
          }}>
          {item.label}
        </button>
      ))}
    </nav>
    {!data && error && <div className="detail-error" role="alert">{error} <button type="button" onClick={refresh}>Retry</button></div>}
    {notice && <p role="status">{notice}</p>}
    {section !== "assignments" && <div className="admin-section-stack">
      <div className="section-heading">
        <h3>{section === "mine" ? "My periodic reviews" : overdueOnly ? "Overdue reviews" : "Periodic reviews"}</h3>
      </div>
      {!data && !error && <p>Loading review queue…</p>}
      {data && !canManage && !canComplete && <div className="permission-state">
        <strong>Review management access required</strong>
        <span>Your account cannot view the organization-wide periodic review queue.</span>
      </div>}
      {section === "mine" && personalError && <p role="alert">{personalError} <button type="button" onClick={refresh}>Retry</button></p>}
      {section === "mine" && !personalRows && !personalError && <p role="status">Loading assigned reviews…</p>}
      {(section === "mine" ? Boolean(personalRows) : canManage) && <div className="admin-section-stack">
        <label htmlFor="review-queue-search">Find a document</label>
        <input id="review-queue-search" type="search" value={search} disabled={busy}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search title, document number, or revision" />
        <div className="table-wrap">
          <table>
            <thead><tr><th>Document</th><th>Version</th><th>Review due</th><th>Status</th>{section === "mine" && <th>Action</th>}</tr></thead>
            <tbody>{rows.map((review) => (
              <tr key={review.id}>
                <td>
                  {canReadDocuments && review.documentVersionId ? (
                    <button type="button" className="document-link" disabled={documentLoading}
                      onClick={() => onOpenDocument(review.documentVersionId)}>
                      {review.title}
                    </button>
                  ) : <strong>{review.title}</strong>}
                  <span>{review.documentNumber}</span>
                </td>
                <td>v{review.revisionLabel}</td>
                <td className={review.overdue ? "due" : ""}>{new Date(review.dueAt).toLocaleString()}</td>
                <td>
                  <span className={`status ${review.overdue ? "status-review-due" : "status-effective"}`}>
                    <span />{review.overdue ? "Overdue" : review.reviewState === "DUE" ? "Due today" : "Scheduled"}
                  </span>
                </td>
                {section === "mine" && <td><button type="button" disabled={busy} aria-expanded={reviewId === review.id}
                  aria-controls={selected?.id === review.id ? "periodic-review-form" : undefined}
                  onClick={() => {
                    setReviewId(reviewId === review.id ? "" : review.id);
                    setActionError("");
                  }}>{reviewId === review.id ? "Hide review form" : "Record review"}</button></td>}
              </tr>
            ))}</tbody>
          </table>
          {!rows.length && <div className="empty-state">
            <strong>{search.trim() && availableRows.length ? "No matching reviews"
              : section === "mine" ? "No assigned periodic reviews" : overdueOnly ? "No overdue reviews" : "No outstanding reviews"}</strong>
            <span>{search.trim() && availableRows.length ? "Try a different document title, number, or revision." : overdueOnly ? "No periodic reviews are currently overdue." : section === "mine" ? "New assigned reviews will appear here." : "All current effective versions are within schedule."}</span>
          </div>}
        </div>
      </div>}
      {selected && <form id="periodic-review-form" key={selected.id} className="admin-form" onSubmit={recordReview}>
        <p ref={reviewHeading} tabIndex={-1}>Review {selected.documentNumber} v{selected.revisionLabel} · {selected.title}</p>
        <label>Outcome<select name="outcome" disabled={busy} required defaultValue="">
          <option value="" disabled>Choose an outcome</option>
          <option value="NO_CHANGE">No change needed</option>
          <option value="REVISION_REQUIRED">Revision required</option>
          <option value="RETIREMENT_REQUIRED">Retirement required</option>
        </select></label>
        <label>Review comments<textarea name="comments" disabled={busy} required minLength={3} maxLength={4000} rows={2} /></label>
        <button type="submit" disabled={busy}>{busy ? "Recording review…" : "Save periodic review"}</button>
        {actionError && <p role="alert">{actionError}</p>}
      </form>}
    </div>}
    {section === "assignments" && canManage && <ApprovalOperations embedded />}
  </section>;
}
