"use client";

import { Fragment, useEffect, useRef, useState, type FormEvent } from "react";
import { ApprovalOperations } from "./approval-operations";
import type { PeriodicReviewer } from "@/lib/reviews/service";
import { reviewStatus, selectExactPeriodicReview, selectPeriodicReviews, type ReviewStatus, type ReviewOwnerFilter } from "@/lib/documents/review-queue-search";


type ReviewRow = {
  id: string;
  documentVersionId: string;
  documentNumber: string;
  title: string;
  revisionLabel: string;
  dueAt: string;
  overdue: boolean;
  assignedToUserId?: string | null;
  reviewState?: ReviewStatus;
};
type DashboardPayload = {
  organizationId: string;
  userId: string;
  capabilities: { canManageReviews: boolean; canReadDocuments: boolean; canCompletePeriodicReviews?: boolean };
  reviews: ReviewRow[];
};
export type ReviewQueueSection = "mine" | "periodic" | "assignments";
export type ReviewQueueJump = { taskId: string | null; section: "mine" | "periodic" };
const sections: { id: ReviewQueueSection; label: string }[] = [
  { id: "mine", label: "My periodic reviews" },
  { id: "periodic", label: "Organization reviews" },
  { id: "assignments", label: "Approval assignments" },
];
const reviewStatusLabel: Record<ReviewStatus, string> = {
  OVERDUE: "Overdue",
  DUE: "Due today",
  UPCOMING: "Scheduled",
};
const emptyStatusLabel: Record<ReviewStatus, string> = {
  OVERDUE: "No overdue reviews",
  DUE: "No reviews due today",
  UPCOMING: "No scheduled reviews",
};

export function ReviewQueueWorkspace({
  active,
  selectedSection,
  onSelectSection,
  onOpenPersonalReview,
  onOrganizationReviewsLoaded,
  personalReviewJump,
  documentLoading,
  onOpenDocument,
}: {
  active: boolean;
  selectedSection: ReviewQueueSection | null;
  onSelectSection: (section: ReviewQueueSection) => void;
  onOpenPersonalReview:(taskId:string)=>void;
  onOrganizationReviewsLoaded: (organizationId: string, reviews: ReviewRow[]) => void;
  personalReviewJump: ReviewQueueJump | null;
  documentLoading: boolean;
  onOpenDocument: (versionId: string) => void;
}) {
  const [previousSection, setPreviousSection] = useState(selectedSection);
  const [previousJump, setPreviousJump] = useState<ReviewQueueJump | null>(null);
  const [targetTaskId, setTargetTaskId] = useState<string | null>(personalReviewJump?.taskId ?? null);
  const [search, setSearch] = useState("");
  const [reviewFilter, setReviewFilter] = useState<ReviewStatus | "all">("all");
  const [ownerFilter, setOwnerFilter] = useState<ReviewOwnerFilter>("all");
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [error, setError] = useState("");
  const [personalRows, setPersonalRows] = useState<ReviewRow[] | null>(null);
  const [personalError, setPersonalError] = useState("");
  const [reviewers, setReviewers] = useState<PeriodicReviewer[] | null>(null);
  const [reviewerError, setReviewerError] = useState("");
  const [reviewId, setReviewId] = useState("");
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const submitting = useRef(false);
  const reviewHeading = useRef<HTMLParagraphElement>(null);
  const sectionHeading = useRef<HTMLHeadingElement>(null);
  if (selectedSection !== previousSection || personalReviewJump !== previousJump) {
    const jumped = personalReviewJump !== previousJump;
    setPreviousSection(selectedSection);
    setPreviousJump(personalReviewJump);
    setSearch("");
    setReviewFilter("all");
    setOwnerFilter("all");
    setReviewId("");
    setActionError("");
    setTargetTaskId(jumped && personalReviewJump?.section === selectedSection ? personalReviewJump.taskId : null);
    if (jumped && personalReviewJump?.taskId) {
      setData(null);
      setPersonalRows(null);
      setPersonalError("");
      setError("");
      setNotice("");
    }
  }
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
        if (body.data.capabilities.canManageReviews) onOrganizationReviewsLoaded(body.data.organizationId, body.data.reviews);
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
  }, [active, revision, personalReviewJump, onOrganizationReviewsLoaded]);

  const canManage = data?.capabilities.canManageReviews ?? false;
  const canComplete = data?.capabilities.canCompletePeriodicReviews ?? false;
  const canReadDocuments = data?.capabilities.canReadDocuments ?? false;
  // A stale or unauthorized exact target must never silently fall back to a
  // different person's queue or expose an unrelated record.
  const section = targetTaskId && selectedSection === personalReviewJump?.section ? selectedSection
    : selectedSection === "mine" && canComplete ? "mine"
    : selectedSection && selectedSection !== "mine" && canManage ? selectedSection
      : canComplete ? "mine" : "periodic";
  const organizationView = canManage && section === "periodic";
  const statusFilter = reviewFilter;

  useEffect(() => {
    if (!active || !organizationView) return;
    const controller = new AbortController();
    fetch("/api/documents/reviews?scope=reviewers", { cache: "no-store", signal: controller.signal })
      .then(async response => {
        const body = await response.json().catch(() => null);
        if (!response.ok || !Array.isArray(body?.data)) throw new Error("Eligible reviewers could not be loaded.");
        if (!controller.signal.aborted) {
          setReviewers(body.data);
          setReviewerError("");
        }
      }).catch(() => {
        if (!controller.signal.aborted) {
          setReviewers(null);
          setReviewerError("Eligible reviewers could not be loaded.");
        }
      });
    return () => controller.abort();
  }, [active, organizationView, revision]);

  if (!active) return null;
  const availableRows = section === "mine" ? personalRows ?? [] : data?.reviews ?? [];
  const eligibleReviewerIds = reviewers ? new Set(reviewers.map(reviewer => reviewer.id)) : undefined;
  const filteredRows = selectPeriodicReviews(availableRows, {
    search, status: statusFilter, owner: organizationView ? ownerFilter : "all", eligibleReviewerIds,
  });
  const canOpenTarget = section === "mine" ? canComplete : organizationView && canReadDocuments;
  const targetedReview = selectExactPeriodicReview(availableRows,targetTaskId,canOpenTarget);
  const rows = targetTaskId ? targetedReview ? [targetedReview] : [] : filteredRows;
  const selected = rows.find(review => review.id === reviewId);
  const eligibleReviewers = reviewers?.filter(reviewer => reviewer.id !== selected?.assignedToUserId) ?? [];
  const reviewerNames = new Map(reviewers?.map(reviewer => [reviewer.id, `${reviewer.firstName} ${reviewer.lastName}`]));

  function refresh() {
    setData(null);
    setPersonalRows(null);
    setError("");
    setPersonalError("");
    setReviewerError("");
    setReviewers(null);
    setRevision(value => value + 1);
  }

  async function recordReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !data || submitting.current || (section === "mine" ? !canComplete : !organizationView)) return;
    const fields = new FormData(event.currentTarget);
    const assignment = organizationView;
    const comment = String(fields.get("comment") ?? "").trim();
    if (comment.length < 3) {
      setActionError(assignment ? "Enter at least three characters for the assignment reason." : "Enter at least three characters of review comments.");
      return;
    }
    const assignedToUserId = fields.get("reviewerId");
    if (assignment && !eligibleReviewers.some(reviewer => reviewer.id === assignedToUserId)) return;
    const scope = { organizationId: data.organizationId, taskId: selected.id };
    const command = assignment
      ? { ...scope, operation: "ASSIGN", assignedToUserId, reason: comment, expectedAssignedToUserId: selected.assignedToUserId ?? null }
      : { ...scope, operation: "COMPLETE", outcome: fields.get("outcome"), comments: comment };
    submitting.current = true;
    setBusy(true);
    setNotice("");
    setActionError("");
    const uncertain = "Unable to confirm the save. Check your refreshed review list before retrying.";
    try {
      const response = await fetch("/api/documents/reviews", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      });
      const body = await response.json().catch(() => null);
      if (response.status === 409) {
        setReviewId("");
        setNotice("This review changed while you were working. No new action was recorded. Check the refreshed assignment before retrying.");
        refresh();
        return;
      }
      if (!response.ok && response.status >= 400 && response.status < 500 && response.status !== 408) {
        setActionError(body?.error ?? "The review could not be saved.");
        return;
      }
      if (!response.ok || body?.data?.[assignment ? "assigned" : "completed"] !== true) throw new Error(uncertain);
      setReviewId("");
      if (!assignment) setTargetTaskId(null);
      const reviewer = eligibleReviewers.find(item => item.id === assignedToUserId);
      setNotice(assignment && reviewer
        ? `${selected.documentNumber} assigned to ${reviewer.firstName} ${reviewer.lastName}.`
        : `Periodic review for ${selected.documentNumber} recorded.`);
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
    <div className="panel-header">
      <div><h2>Review queue workspace</h2></div>
      {data && section !== "assignments" && <button className="secondary-button" type="button" disabled={busy}
        onClick={() => { setReviewId(""); setActionError(""); setNotice(""); refresh(); }}>Refresh review queue</button>}
    </div>
    <nav className="section-nav" aria-label="Review queue sections">
      {sections.filter(item => item.id === "mine" ? canComplete : canManage).map((item) => (
        <button type="button" key={item.id} className={section === item.id ? "active" : ""}
          aria-current={section === item.id ? "page" : undefined} disabled={busy}
          onClick={() => onSelectSection(item.id)}>
          {item.label}
        </button>
      ))}
    </nav>
    {!data && error && <div className="detail-error" role="alert">{error} <button type="button" onClick={refresh}>Retry</button></div>}
    {notice && <p role="status">{notice}</p>}
    {section !== "assignments" && <div className="admin-section-stack">
      <div className="section-heading">
        <h3 ref={sectionHeading} tabIndex={-1}>{section === "mine" ? "My periodic reviews" : "Organization reviews"}</h3>
      </div>
      {!data && !error && <p>Loading review queue…</p>}
      {data && section === "mine" && !canComplete && <p role="status">Your account cannot open this assigned review.</p>}
      {data && section !== "mine" && !canManage && !canComplete && <div className="permission-state">
        <strong>Review management access required</strong>
        <span>Your account cannot view the organization-wide periodic review queue.</span>
      </div>}
      {organizationView && reviewerError && <p role="alert">{reviewerError} <button type="button" onClick={refresh}>Retry</button></p>}
      {section === "mine" && personalError && <p role="alert">{personalError} <button type="button" onClick={refresh}>Retry</button></p>}
      {section === "mine" && canComplete && !personalRows && !personalError && <p role="status">Loading assigned reviews…</p>}
      {targetTaskId && data && (section === "mine" ? personalRows || !canComplete : true) && !targetedReview &&
        <p role="status">This review is no longer available in the selected authorized queue. Return to all reviews to find current work.</p>}
      {(section === "mine" ? Boolean(personalRows) : canManage) && <div className="admin-section-stack">
        {targetTaskId ? <button className="secondary-button" type="button" disabled={busy} onClick={() => {
          setTargetTaskId(null);
          sectionHeading.current?.focus();
        }}>
          {section === "mine" ? "Show all assigned reviews" : "Show all organization reviews"}
        </button> : <div className="review-queue-filters">
          <label>Find a document
            <input id="review-queue-search" type="search" value={search} disabled={busy}
              onChange={(event) => { setSearch(event.target.value); setReviewId(""); setActionError(""); }}
              placeholder="Search title, document number, or revision" />
          </label>
          <label>Status
            <select value={reviewFilter} disabled={busy} onChange={event => {
              const filter = event.target.value as ReviewStatus | "all";
              setReviewFilter(filter);
              if (selected && filter !== "all" && reviewStatus(selected) !== filter) {
                setReviewId("");
                setActionError("");
              }
            }}>
              <option value="all">All open reviews</option>
              {Object.entries(reviewStatusLabel).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          {organizationView && <label>Assignment status
            <select value={ownerFilter} disabled={busy || !reviewers} onChange={event => {
              setOwnerFilter(event.target.value as ReviewOwnerFilter);
              setReviewId(""); setActionError("");
            }}>
              <option value="all">All reviewers</option>
              <option value="attention">Needs eligible reviewer</option>
              <option value="assigned">Assigned to eligible reviewer</option>
            </select>
          </label>}
          {section === "mine" && rows.length > 0 && !selected && <button type="button" className="secondary-button" disabled={busy}
            onClick={() => { setReviewId(rows[0].id); setActionError(""); }}>Open next assigned review</button>}
        </div>}
        {organizationView && targetedReview && canComplete && targetedReview.assignedToUserId===data?.userId &&
          <button type="button" className="secondary-button" disabled={busy} onClick={()=>onOpenPersonalReview(targetedReview.id)}>Open my assigned review</button>}
        <div className="table-wrap periodic-review-table">
          <table>
            <thead><tr><th>Document</th><th>Version</th><th>Review due</th><th>Status</th>{organizationView && <th>Reviewer</th>}<th>Action</th></tr></thead>
            <tbody>{rows.map((review) => (
              <Fragment key={review.id}>
                <tr>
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
                      <span />{reviewStatusLabel[reviewStatus(review)]}
                    </span>
                  </td>
                  {organizationView && <td>{!review.assignedToUserId ? "Unassigned"
                    : reviewerNames.get(review.assignedToUserId) ?? (reviewers ? "Assigned · reviewer unavailable" : "Assigned")}</td>}
                  <td><button type="button" disabled={busy || (organizationView && !reviewers)} aria-expanded={selected?.id === review.id}
                    aria-controls={selected?.id === review.id ? "periodic-review-form" : undefined}
                    onClick={() => {
                      setReviewId(reviewId === review.id ? "" : review.id);
                      setActionError("");
                    }}>{reviewId === review.id ? "Hide form"
                      : organizationView ? review.assignedToUserId ? "Reassign reviewer" : "Assign reviewer" : "Record review"}</button></td>
                </tr>
                {selected?.id === review.id && <tr className="periodic-review-form-row"><td colSpan={organizationView ? 6 : 5}>
                  <form id="periodic-review-form" className="admin-form"
                    aria-labelledby="periodic-review-form-heading" onSubmit={recordReview}>
                    <p id="periodic-review-form-heading" ref={reviewHeading} tabIndex={-1}>{organizationView ? "Assign review for" : "Review"} {selected.documentNumber} v{selected.revisionLabel} · {selected.title}</p>
                    {organizationView ? <label>Reviewer<select name="reviewerId" disabled={busy || eligibleReviewers.length === 0} required defaultValue="">
                      <option value="" disabled>{eligibleReviewers.length ? "Choose a reviewer" : "No other eligible reviewers"}</option>
                      {eligibleReviewers.map(reviewer => <option key={reviewer.id} value={reviewer.id}>
                        {reviewer.lastName}, {reviewer.firstName}
                      </option>)}
                    </select></label> : <label>Outcome<select name="outcome" disabled={busy} required defaultValue="">
                      <option value="" disabled>Choose an outcome</option>
                      <option value="NO_CHANGE">No change needed</option>
                      <option value="REVISION_REQUIRED">Revision required</option>
                      <option value="RETIREMENT_REQUIRED">Retirement required</option>
                    </select></label>}
                    <label>{organizationView ? "Assignment reason" : "Review comments"}
                      <textarea name="comment" disabled={busy} required minLength={3} maxLength={4000} rows={2} />
                    </label>
                    <button type="submit" disabled={busy || (organizationView && eligibleReviewers.length === 0)}>
                      {busy ? "Saving review…" : organizationView ? "Save assignment" : "Save periodic review"}
                    </button>
                    {actionError && <p role="alert">{actionError}</p>}
                  </form>
                </td></tr>}
              </Fragment>
            ))}</tbody>
          </table>
          {!rows.length && <div className="empty-state">
            <strong>{targetTaskId ? "Selected review unavailable"
              : (search.trim() || ownerFilter !== "all") && availableRows.length ? "No matching reviews"
              : statusFilter !== "all" ? emptyStatusLabel[statusFilter]
              : section === "mine" ? "No assigned periodic reviews" : "No outstanding reviews"}</strong>
            {search.trim() && availableRows.length > 0 && <span>Try a different document title, number, or revision.</span>}
          </div>}
        </div>
      </div>}
    </div>}
    {section === "assignments" && canManage && <ApprovalOperations onOpenDocument={onOpenDocument} documentLoading={documentLoading} canReadDocuments={canReadDocuments} />}
  </section>;
}
