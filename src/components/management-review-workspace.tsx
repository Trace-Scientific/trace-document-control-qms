"use client";

import Link from "next/link";
import { QualitySourceFollowUpControl } from "./quality-source-follow-up";
import { linkedFollowUpAllowsCompletion } from "@/lib/quality/source-follow-up";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { GovernedEvidenceFilePicker } from "@/components/governed-evidence-file-picker";
import { requirementSourceUrl } from "@/lib/audits/requirement-source-types";
import {
  availableReviewActionTransitions, availableReviewTransitions, groupReviewActions, reviewInputTypes, reviewSnapshotLabels,
  type AssignedReviewAction, type ReviewDetail, type ReviewInputType, type ReviewSummary, type ReviewSnapshotSource,
  type ReviewTransition,
} from "@/lib/audits/management-review-workspace";

const endpoint = "/api/audits/management-reviews";
const inputLabels = {
  AUDIT_SUMMARY: "Audit summary", QUALITY_METRICS: "Quality metrics", CAPA_STATUS: "CAPA status",
  RISK_TRENDS: "Risk trends", RESOURCE_NEEDS: "Resource needs", CUSTOMER_FEEDBACK: "Customer feedback", OTHER: "Other",
};
const statusLabels = {
  PLANNED: "Planned", OPEN: "Open", IN_PROGRESS: "In progress", COMPLETED: "Completed", CANCELLED: "Cancelled",
};
const reviewTransitionLabels: Record<ReviewTransition, string> = {
  IN_PROGRESS: "Start review", COMPLETED: "Complete review", CANCELLED: "Cancel review",
};
const displayTime = (value: string) => new Date(value).toLocaleString();
type Owner = { id: string; firstName: string; lastName: string };
type Worklist = {
  reviews: ReviewSummary[]; owners: Owner[]; canManage: boolean; snapshotSources: ReviewSnapshotSource[];
  assignedActions?: AssignedReviewAction[];
};
type ReviewView = "active" | "closed" | "all";
type FollowUpFilter = { query: string; overdueOnly: boolean };
const defaultFollowUpFilter: FollowUpFilter = { query: "", overdueOnly: false };
const reviewSections = [
  ["overview", "Overview"], ["inputs", "Inputs"], ["decisions", "Decisions"], ["actions", "Follow-up actions"],
] as const;
type ReviewSection = typeof reviewSections[number][0];
type Save = (event: FormEvent<HTMLFormElement>, operation: string, message: string, fields?: Record<string, string | number | null>) => Promise<boolean>;

async function requestReview<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...options, cache: "no-store" });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error ?? "Management review request failed.");
  return payload.data;
}

function Field({ name, maxLength, children, multiline }: {
  name: string; maxLength: number; children: ReactNode; multiline?: boolean;
}) {
  return <label>{children}
    {multiline ? <textarea name={name} maxLength={maxLength} rows={3} required /> :
      <input name={name} maxLength={maxLength} required />}
  </label>;
}

export function ManagementReviewWorkspace({ initialReviewId, initialInputId, initialActionId, showAssignedActions = false }: {
  initialReviewId?: string; initialInputId?: string; initialActionId?: string; showAssignedActions?: boolean;
} = {}) {
  const [worklist, setWorklist] = useState<Worklist | null>(null);
  const [reviewId, setReviewId] = useState(initialReviewId ?? "");
  const [view, setView] = useState<ReviewView>("active");
  const [query, setQuery] = useState("");
  const [followUpFilter, setFollowUpFilter] = useState(defaultFollowUpFilter);
  const [section, setSection] = useState<ReviewSection>(initialInputId ? "inputs" : initialActionId ? "actions" : "overview");
  const [linkedInputId, setLinkedInputId] = useState(initialInputId);
  const [linkedActionId, setLinkedActionId] = useState(initialActionId);
  const [assignedActionOpen, setAssignedActionOpen] = useState(initialActionId ?? "");
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const returnFocusAction = useRef("");
  const assignmentHeading = useRef<HTMLHeadingElement>(null);
  const loading = revision !== loaded;
  const locked = busy || loading;
  const selected = worklist?.reviews.find(review => review.id === reviewId);
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matchingReviews = worklist?.reviews.filter(review => {
    const active = review.status === "PLANNED" || review.status === "IN_PROGRESS";
    const text = `${review.reviewNumber} ${review.title}`.toLowerCase();
    return (view === "all" || active === (view === "active")) && terms.every(term => text.includes(term));
  }) ?? [];
  const pinnedReview = selected && !matchingReviews.some(review => review.id === selected.id) ? selected : undefined;

  useEffect(() => {
    const controller = new AbortController();
    requestReview<Worklist>(endpoint + (showAssignedActions ? "?assignedToMe=1" : ""), { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        setWorklist(data);
        setLoaded(revision);
      })
      .catch(problem => {
        if (controller.signal.aborted) return;
        setWorklist(null);
        setError(problem.message);
        setLoaded(revision);
      });
    return () => controller.abort();
  }, [revision, showAssignedActions]);

  useEffect(() => {
    if (assignedActionOpen || !returnFocusAction.current || !worklist) return;
    const previous = document.getElementById(`my-review-follow-up-${returnFocusAction.current}`);
    (previous ?? assignmentHeading.current)?.focus();
    returnFocusAction.current = "";
  }, [assignedActionOpen, worklist]);

  function openAssignedAction(action: AssignedReviewAction) {
    setReviewId(action.reviewId);
    setSection("actions");
    setFollowUpFilter(defaultFollowUpFilter);
    setLinkedInputId(undefined);
    setLinkedActionId(action.id);
    setAssignedActionOpen(action.id);
    setError("");
    setNotice("");
  }

  const save: Save = async (event, operation, message, fields = {}) => {
    event.preventDefault();
    if (submitting.current || loading) return false;
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    const { evidenceFileId, scheduledAt, dueAt, ...body } = values;
    const instant = (value?: FormDataEntryValue) => typeof value === "string" && value
      ? new Date(value).toISOString() : undefined;
    submitting.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await requestReview<{ id?: string; created?: boolean }>(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ operation, ...body, ...fields, evidenceFileId: evidenceFileId || undefined,
          scheduledAt: instant(scheduledAt), dueAt: instant(dueAt) ?? (operation === "revise-action-assignment" ? null : undefined) }),
      });
      form.reset();
      if (operation === "create-review" && result.id) {
        setReviewId(result.id);
        setSection("overview");
        setLinkedInputId(undefined);
        setLinkedActionId(undefined);
        setFollowUpFilter(defaultFollowUpFilter);
      }
      setNotice(operation === "add-source-snapshot" && result.created === false
        ? "The same snapshot was already recorded today." : message);
      setRevision(value => value + 1);
      return true;
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "The change could not be saved.");
      return false;
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  return <div className="client-billing-center">
    <h2>Management review</h2>
    <button type="button" disabled={locked} onClick={() => {
      setError(""); setNotice(""); setRevision(value => value + 1);
    }}>Refresh reviews</button>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    {loading && <p role="status">Loading management reviews…</p>}
    {worklist && <>
      {showAssignedActions && <div hidden={Boolean(assignedActionOpen)}>
        <section aria-labelledby="my-review-follow-ups">
          <h3 id="my-review-follow-ups" tabIndex={-1} ref={assignmentHeading}>My review follow-ups</h3>
          <p><Link href="/?reviewFollowUps=all#operational-workspaces" prefetch={false}>Browse all management reviews</Link></p>
          {worklist.assignedActions?.length ? <ul>{worklist.assignedActions.map(action => <li key={action.id}>
            <button id={`my-review-follow-up-${action.id}`} type="button" className="management-review-record-text" disabled={locked}
              onClick={() => openAssignedAction(action)}>{action.description}</button>
            <p>{action.reviewNumber} · {statusLabels[action.status]}
              {action.dueAt && <> · Due <time dateTime={action.dueAt}>{displayTime(action.dueAt)}</time></>}
              {action.overdue && <> · <strong>Overdue</strong></>}
            </p>
          </li>)}</ul> : <p>No open review follow-ups are assigned to you.</p>}
        </section>
      </div>}
      {!showAssignedActions && <section>
        <h3>Reviews</h3>
        {worklist.reviews.length === 0 ? <p>No management reviews have been scheduled.</p> : <>
          <div className="management-review-filters">
            <label>Review status
              <select value={view} onChange={event => setView(event.target.value as ReviewView)}>
                <option value="active">Active reviews</option>
                <option value="closed">Completed or cancelled</option>
                <option value="all">All reviews</option>
              </select>
            </label>
            <label>Find a review
              <input type="search" value={query} onChange={event => setQuery(event.target.value)}
                placeholder="Review number or title" />
            </label>
          </div>
          <p role="status">{matchingReviews.length > 0
            ? `${matchingReviews.length} ${matchingReviews.length === 1 ? "review matches" : "reviews match"}`
            : "No reviews match these filters."}</p>
          {(matchingReviews.length > 0 || pinnedReview) && <label>Review
            <select value={selected?.id ?? ""} disabled={locked} onChange={event => {
              setReviewId(event.target.value); setSection("overview"); setFollowUpFilter(defaultFollowUpFilter);
              setLinkedInputId(undefined);
              setLinkedActionId(undefined);
              setError(""); setNotice("");
            }}>
              <option value="">Select a review</option>
              {pinnedReview && <option value={pinnedReview.id}>
                {pinnedReview.reviewNumber} · {pinnedReview.title} · {statusLabels[pinnedReview.status]} (current selection)
              </option>}
              {matchingReviews.map(review => <option key={review.id} value={review.id}>
                {review.reviewNumber} · {review.title} · {statusLabels[review.status]}
              </option>)}
            </select>
          </label>}
        </>}
        {!loading && reviewId && !selected && <p role="status">The selected review is unavailable.</p>}
      </section>}
      <div hidden={showAssignedActions && !assignedActionOpen}>
        {showAssignedActions && <button type="button" disabled={locked} onClick={() => {
          returnFocusAction.current = assignedActionOpen;
          setAssignedActionOpen("");
        }}>Back to my review follow-ups</button>}
        {showAssignedActions && !loading && reviewId && !selected && <p role="status">The selected review is unavailable.</p>}
        {selected && <ReviewRecord key={selected.id} reviewId={selected.id} revision={loaded} onFollowUpChanged={()=>setRevision(v=>v+1)}
          owners={worklist.owners} canManage={worklist.canManage} snapshotSources={worklist.snapshotSources} workspaceLocked={locked}
          followUpFilter={followUpFilter} onFollowUpFilterChange={setFollowUpFilter}
          section={section} onSectionChange={setSection} linkedInputId={linkedInputId} linkedActionId={linkedActionId}
          onActionOpened={() => setLinkedActionId(undefined)}
          onInputOpened={() => setLinkedInputId(undefined)} save={save} />}
      </div>
      {!showAssignedActions && worklist.canManage && <details className="workspace-disclosure">
        <summary>Schedule a review</summary>
        <form onSubmit={event => save(event, "create-review", "Management review created.")}>
          <fieldset disabled={locked}>
            <legend>Review details</legend>
            <Field name="reviewNumber" maxLength={120}>Review number</Field>
            <Field name="title" maxLength={240}>Title</Field>
            <label>Scheduled date and time (local)<input type="datetime-local" name="scheduledAt" /></label>
            <button>Create review</button>
          </fieldset>
        </form>
      </details>}
    </>}
  </div>;
}

function ReviewRecord({ reviewId, revision, owners, canManage, snapshotSources, workspaceLocked, followUpFilter, onFollowUpFilterChange,
  section, onSectionChange, linkedInputId, linkedActionId, onInputOpened, onActionOpened, save,onFollowUpChanged }: {
  reviewId: string; revision: number; owners: Owner[]; canManage: boolean;
  snapshotSources: ReviewSnapshotSource[]; workspaceLocked: boolean;
  followUpFilter: FollowUpFilter; onFollowUpFilterChange: (filter: FollowUpFilter) => void;
  section: ReviewSection; onSectionChange: (section: ReviewSection) => void;
  linkedInputId?: string; linkedActionId?: string; onInputOpened: () => void; onActionOpened: () => void; save: Save; onFollowUpChanged:()=>void;
}) {
  const [review, setReview] = useState<ReviewDetail | null>(null);
  const [loadedRevision, setLoadedRevision] = useState(-1);
  const [error, setError] = useState("");
  const inputForm = useRef<HTMLDetailsElement>(null);
  const decisionForm = useRef<HTMLDetailsElement>(null);
  const formToOpen = useRef<"inputs" | "decisions" | null>(null);
  const refreshing = revision !== loadedRevision;
  const locked = workspaceLocked || refreshing;
  useEffect(() => {
    const controller = new AbortController();
    requestReview<ReviewDetail>(endpoint + "?reviewId=" + encodeURIComponent(reviewId), { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        setReview(data);
        setLoadedRevision(revision);
        setError("");
      })
      .catch(problem => { if (!controller.signal.aborted) setError(problem.message); });
    return () => controller.abort();
  }, [reviewId, revision]);

  useEffect(() => {
    if (formToOpen.current !== section) return;
    formToOpen.current = null;
    const disclosure = section === "inputs" ? inputForm.current : decisionForm.current;
    if (!disclosure) return;
    disclosure.open = true;
    disclosure.querySelector<HTMLElement>("select, textarea")?.focus();
  }, [section]);

  useEffect(() => {
    if (!review || section !== "actions" || !linkedActionId) return;
    const action = document.getElementById(`review-action-${linkedActionId}`);
    if (!action) return;
    const history = action.closest("details");
    if (history) history.open = true;
    action.focus();
    onActionOpened();
  }, [review, section, linkedActionId, onActionOpened]);

  if (error) return <p role="alert">{error}</p>;
  if (!review) return <p role="status">Loading review record…</p>;
  const fields = { managementReviewId: review.id };
  const { openActions, closedActions } = groupReviewActions(review.actions);
  const overdueCount = openActions.filter(action => action.overdue).length;
  const actionTerms = followUpFilter.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const followUps = openActions.map(action => {
    const text = `${action.description} ${action.ownerName}`.toLowerCase();
    return { action, visible: (!followUpFilter.overdueOnly || action.overdue) && actionTerms.every(term => text.includes(term)) };
  });
  const visibleActionCount = followUps.filter(item => item.visible).length;
  const hasDecision = review.decisions.length > 0;
  const inProgress = review.status === "IN_PROGRESS";
  const transitions = availableReviewTransitions(review.status).filter(status =>
    status !== "COMPLETED" || (review.hasInputs && hasDecision));

  function openForm(target: "inputs" | "decisions") {
    formToOpen.current = target;
    onSectionChange(target);
  }

  return <section>
    <h3>{review.reviewNumber} · {review.title}</h3>
    {refreshing && <p role="status">Refreshing review record…</p>}
    <dl>
      <div><dt>Status</dt><dd>{statusLabels[review.status]}</dd></div>
      {review.scheduledAt && <div><dt>Scheduled</dt><dd>{displayTime(review.scheduledAt)}</dd></div>}
      {review.startedAt && <div><dt>Started</dt><dd>{displayTime(review.startedAt)}</dd></div>}
      {review.completedAt && <div><dt>Completed</dt><dd>{displayTime(review.completedAt)}</dd></div>}
    </dl>
    <nav className="management-review-sections" aria-label="Selected management review sections">
      {reviewSections.map(([value, label]) => <button key={value} type="button" onClick={() => onSectionChange(value)}
        aria-current={section === value ? "page" : undefined} aria-controls={`review-${review.id}-${value}`}>{label}</button>)}
    </nav>
    <div id={`review-${review.id}-overview`} hidden={section !== "overview"}>
      {canManage && inProgress && <div aria-label="Completion requirements" role="group">
        <h4>Ready to complete?</h4>
        <ul>
          <li>{review.hasInputs ? "Review input recorded" : <>
            Review input needed · <button type="button" disabled={locked} onClick={() => openForm("inputs")}>Record input</button>
          </>}</li>
          <li>{hasDecision ? "Decision recorded" : <>
            Decision needed · <button type="button" disabled={locked} onClick={() => openForm("decisions")}>Record decision</button>
          </>}</li>
        </ul>
      </div>}
      {canManage && transitions.length > 0 && <ReviewStatusAction transitions={transitions} locked={locked}
        onSubmit={(event, toStatus) => save(event, "transition-review", "Review status updated.", { ...fields, toStatus })} />}
      <StatusHistory label="Review status history" entries={review.history} />
    </div>
    <div id={`review-${review.id}-actions`} hidden={section !== "actions"}>
      <section aria-labelledby={`review-actions-${review.id}`}>
        <h4 id={`review-actions-${review.id}`}>Follow-up actions</h4>
        {linkedActionId && !review.actions.some(action => action.id === linkedActionId) &&
          <p role="status">The linked follow-up is unavailable.</p>}
        {canManage && review.status === "IN_PROGRESS" && <details className="workspace-disclosure">
          <summary>Assign a follow-up action</summary>
          <div className="workspace-disclosure-content">
            <form onSubmit={event => save(event, "add-action", "Follow-up action assigned.", fields)}>
              <fieldset disabled={locked}>
                <Field name="description" maxLength={10000} multiline>Action</Field>
                <label>Owner<select name="ownerUserId" required>
                  <option value="">Select an active user</option>
                  {owners.map(owner => <option value={owner.id} key={owner.id}>{owner.firstName} {owner.lastName}</option>)}
                </select></label>
                <label>Due date and time (local)<input name="dueAt" type="datetime-local" /></label>
                <button disabled={owners.length === 0}>Assign action</button>
              </fieldset>
            </form>
          </div>
        </details>}
        {openActions.length > 0 ? <>
          <div className="management-review-filters">
            <label>Find open actions
              <input type="search" value={followUpFilter.query} placeholder="Action or owner"
                onChange={event => onFollowUpFilterChange({ ...followUpFilter, query: event.target.value })} />
            </label>
            <label className="management-review-overdue">
              <input type="checkbox" checked={followUpFilter.overdueOnly}
                onChange={event => onFollowUpFilterChange({ ...followUpFilter, overdueOnly: event.target.checked })} />
              Overdue only ({overdueCount})
            </label>
          </div>
          <p role="status">{visibleActionCount > 0
            ? `Showing ${visibleActionCount} of ${openActions.length} open actions`
            : "No open actions match these filters."}</p>
          <ul>{followUps.map(({ action, visible }) =>
            <FollowUpAction key={action.id} action={action} hidden={!visible} canManage={canManage} locked={locked} save={save} reviewId={review.id} owners={owners} canRevise={review.status === "IN_PROGRESS" || review.status === "COMPLETED"} canLinkFollowUp={Boolean(review.canLinkQualityFollowUp)&&(review.status==="IN_PROGRESS"||review.status==="COMPLETED")} onFollowUpChanged={onFollowUpChanged} />,
          )}</ul>
        </> : <p>No open follow-up actions.</p>}
        {closedActions.length > 0 && <details className="workspace-disclosure">
          <summary>Completed and cancelled actions ({closedActions.length})</summary>
          <div className="workspace-disclosure-content"><ul>{closedActions.map(action =>
            <FollowUpAction key={action.id} action={action} canManage={canManage} locked={locked} save={save} reviewId={review.id} owners={owners} canRevise={false} canLinkFollowUp={false} onFollowUpChanged={onFollowUpChanged} />,
          )}</ul></div>
        </details>}
      </section>
    </div>
    <div id={`review-${review.id}-inputs`} hidden={section !== "inputs"}>
      <h4>Review inputs</h4>
      {canManage && (review.status === "PLANNED" || review.status === "IN_PROGRESS") && <>
        {snapshotSources.length > 0 && <details className="workspace-disclosure"><summary>Capture module snapshot</summary>
          <div className="workspace-disclosure-content">
            <form onSubmit={event => save(event, "add-source-snapshot", "Module snapshot recorded.", fields)}>
              <fieldset disabled={locked}><legend>Source module</legend>
                <label>Module<select name="source" required>
                  <option value="">Select a module</option>
                  {snapshotSources.map(source => <option key={source} value={source}>{reviewSnapshotLabels[source]}</option>)}
                </select></label>
                <p>Capture current organization totals as a dated input to this review.</p>
                <button>Capture snapshot</button>
              </fieldset>
            </form>
          </div>
        </details>}
        <details ref={inputForm} className="workspace-disclosure"><summary>Record a review input</summary>
          <div className="workspace-disclosure-content">
            <AddReviewInput locked={locked} onSave={event => save(event, "add-input", "Review input recorded.", fields)} />
          </div>
        </details>
      </>}
      <RecordedReviewInputs review={review} linkedInputId={section === "inputs" ? linkedInputId : undefined}
        onInputOpened={onInputOpened} />
    </div>
    <div id={`review-${review.id}-decisions`} hidden={section !== "decisions"}>
      <h4>Decisions</h4>
      {canManage && inProgress && <details ref={decisionForm} className="workspace-disclosure">
        <summary>Record a decision</summary>
        <div className="workspace-disclosure-content">
          <form onSubmit={event => save(event, "add-decision", "Decision recorded.", fields)}>
            <fieldset disabled={locked}><legend>Record a decision</legend>
              <Field name="decision" maxLength={10000} multiline>Decision</Field>
              <Field name="rationale" maxLength={10000} multiline>Rationale</Field>
              <button>Record decision</button>
            </fieldset>
          </form>
        </div>
      </details>}
      {review.decisions.length ? review.decisions.map(decision => {
        const preview = decision.decision.replace(/\s+/g, " ").trim();
        const title = preview.length > 120 ? preview.slice(0, 117).trimEnd() + "…" : preview;
        return <details key={decision.id} className="workspace-disclosure">
          <summary>{title} · <time dateTime={decision.recordedAt}>{displayTime(decision.recordedAt)}</time></summary>
          <div className="workspace-disclosure-content">
            {title !== decision.decision && <p className="management-review-record-text">{decision.decision}</p>}
            <p className="management-review-record-text">{decision.rationale}</p>
          </div>
        </details>;
      }) : <p>No decisions have been recorded.</p>}
    </div>
  </section>;
}

function RecordedReviewInputs({ review, linkedInputId, onInputOpened }: {
  review: ReviewDetail; linkedInputId?: string; onInputOpened: () => void;
}) {
  const [filter, setFilter] = useState<ReviewInputType | "all">("all");
  const linkedInput = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const details = linkedInput.current;
    if (!linkedInputId || !details) return;
    details.open = true;
    details.querySelector("summary")?.focus();
    onInputOpened();
  }, [linkedInputId, onInputOpened]);
  const unavailable = linkedInputId && !review.inputs.some(input => input.id === linkedInputId);
  const types = new Set(review.inputs.map(input => input.inputType));
  const visibleCount = filter === "all" ? review.inputs.length : review.inputs.filter(input => input.inputType === filter).length;
  return <>
    {unavailable && <p role="status">The linked review input is unavailable.</p>}
    {!review.inputs.length && <p>{review.hasInputs
      ? "The recorded inputs require additional source permissions."
      : "No inputs have been recorded."}</p>}
    {types.size > 1 && <>
      <label>Input type filter
        <select value={filter} onChange={event => setFilter(event.target.value as ReviewInputType | "all")}>
          <option value="all">All input types</option>
          {reviewInputTypes.filter(type => types.has(type)).map(type =>
            <option key={type} value={type}>{inputLabels[type]}</option>)}
        </select>
      </label>
      <p role="status">Showing {visibleCount} of {review.inputs.length} visible inputs</p>
    </>}
    {review.inputs.map(input => <details key={input.id} className="workspace-disclosure"
      ref={input.id === linkedInputId ? linkedInput : undefined}
      hidden={filter !== "all" && filter !== input.inputType}>
      <summary>{inputLabels[input.inputType]}
        {input.qaPlanId ? " · QA program snapshot" : input.snapshotSource ? ` · ${reviewSnapshotLabels[input.snapshotSource]}` : ""}
        {" · "}<time dateTime={input.recordedAt}>{displayTime(input.recordedAt)}</time>
        {input.evidence?.available && " · Evidence attached"}
      </summary>
      <div className="workspace-disclosure-content">
        <p className="management-review-record-text">{input.summary}</p>
        {input.qaPlanId && <p><Link href={requirementSourceUrl("QA_PLAN", input.qaPlanId) + "&section=indicators"}
          prefetch={false}>Open source QA indicators</Link></p>}
        {input.evidence && <p>{input.evidence.available
          ? <a href={endpoint + "/" + review.id + "/evidence/" + input.id}>Download {input.evidence.name}</a>
          : <>Evidence unavailable · {input.evidence.name}</>}
        </p>}
      </div>
    </details>)}
  </>;
}

const actionTransitionLabels = { IN_PROGRESS: "Start action", COMPLETED: "Complete action", CANCELLED: "Cancel action" };

function FollowUpAction({ action, hidden, canManage, locked, save, reviewId, owners, canRevise,canLinkFollowUp,onFollowUpChanged }: {
  action: ReviewDetail["actions"][number]; hidden?: boolean; canManage: boolean; locked: boolean; save: Save;
  reviewId: string; owners: Owner[]; canRevise: boolean; canLinkFollowUp:boolean;onFollowUpChanged:()=>void;
}) {
  const transitions = availableReviewActionTransitions(action.status).filter(status=>status!=="COMPLETED"||linkedFollowUpAllowsCompletion(action.qualityFollowUp));
  const currentDue = action.dueAt ? new Date(action.dueAt) : null;
  const localDue = currentDue ? new Date(currentDue.getTime() - currentDue.getTimezoneOffset() * 60000).toISOString().slice(0, 23) : "";
  return <li id={`review-action-${action.id}`} tabIndex={-1} hidden={hidden}>
    <strong>{action.description}</strong>
    <p>{statusLabels[action.status]} · {action.ownerName}
      {action.dueAt && <> · Due <time dateTime={action.dueAt}>{displayTime(action.dueAt)}</time></>}
      {action.overdue && <> · <strong>Overdue</strong></>}
    </p>
    <QualitySourceFollowUpControl source="MANAGEMENT_REVIEW_ACTION" sourceId={action.id} followUp={action.qualityFollowUp} canLink={canLinkFollowUp&&["OPEN","IN_PROGRESS"].includes(action.status)} locked={locked} onChanged={onFollowUpChanged}/>
    {canManage && transitions.length > 0 && <details className="workspace-disclosure">
      <summary>Update action</summary>
      <div className="workspace-disclosure-content">
        <form onSubmit={event => save(event, "transition-action", "Follow-up action updated.", { managementReviewActionId: action.id })}>
          <fieldset disabled={locked}>
            <label>Action status change<select name="toStatus" defaultValue="" required>
              <option value="" disabled>Choose a status change</option>
              {transitions.map(transition => <option key={transition} value={transition}>{actionTransitionLabels[transition]}</option>)}
            </select></label>
            <Field name="reason" maxLength={2000} multiline>Reason</Field>
            <button>Save action status</button>
          </fieldset>
        </form>
      </div>
    </details>}
    {canManage && canRevise && transitions.length > 0 && <details className="workspace-disclosure">
      <summary>Change owner or due date</summary>
      <div className="workspace-disclosure-content">
        <form key={action.assignmentVersion} onSubmit={event => save(event, "revise-action-assignment", "Follow-up assignment updated.", {
          managementReviewId: reviewId, managementReviewActionId: action.id, expectedAssignmentVersion: action.assignmentVersion,
        })}>
          <fieldset disabled={locked}>
            <label>Owner<select name="ownerUserId" defaultValue={action.ownerUserId} required>
              {!owners.some(owner => owner.id === action.ownerUserId) && <option value={action.ownerUserId} disabled>{action.ownerName} (inactive — choose replacement)</option>}
              {owners.map(owner => <option key={owner.id} value={owner.id}>{owner.firstName} {owner.lastName}</option>)}
            </select></label>
            <label>Due date and time (local, optional)<input name="dueAt" type="datetime-local" step="0.001" defaultValue={localDue} /></label>
            <Field name="reason" maxLength={1000} multiline>Reason for change</Field>
            <button disabled={owners.length === 0}>Save assignment</button>
          </fieldset>
        </form>
      </div>
    </details>}
    {action.assignmentHistory.length > 0 && <details className="workspace-disclosure"><summary>Assignment history ({action.assignmentHistory.length})</summary>
      <ul>{action.assignmentHistory.map(change => <li key={change.id}>
        <strong>Revision {change.version}</strong> · {displayTime(change.createdAt)}
        <p>{change.previousOwnerName} → {change.nextOwnerName}</p>
        <p>Due: {change.previousDueAt ? displayTime(change.previousDueAt) : "Not set"} → {change.nextDueAt ? displayTime(change.nextDueAt) : "Not set"}</p>
        <p>{change.reason}</p>
      </li>)}</ul>
    </details>}
    <StatusHistory label="Action status history" entries={action.history} />
  </li>;
}

function AddReviewInput({ locked, onSave }: { locked: boolean; onSave: (event: FormEvent<HTMLFormElement>) => Promise<boolean> }) {
  const [attachmentPending, setAttachmentPending] = useState(false);
  const [attachmentRevision, setAttachmentRevision] = useState(0);
  return <form onSubmit={async event => {
    if (attachmentPending) {
      event.preventDefault();
      return;
    }
    if (await onSave(event)) setAttachmentRevision(value => value + 1);
  }}>
    <fieldset disabled={locked}><legend>Record a review input</legend>
      <label>Input type<select name="inputType" required>
        <option value="">Select an input type</option>
        {reviewInputTypes.map(type => <option key={type} value={type}>{inputLabels[type]}</option>)}
      </select></label>
      <Field name="summary" maxLength={10000} multiline>Summary</Field>
      <GovernedEvidenceFilePicker key={attachmentRevision} domain="management-review" name="evidenceFileId" disabled={locked}
        onAttachmentPendingChange={setAttachmentPending} />
      <button disabled={attachmentPending}>Record input</button>
    </fieldset>
  </form>;
}

function ReviewStatusAction({ transitions, locked, onSubmit }: {
  transitions: ReviewTransition[];
  locked: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>, toStatus: ReviewTransition) => Promise<boolean>;
}) {
  const [selected, setSelected] = useState("");
  const transition = transitions.find(status => status === selected);
  return <details className="workspace-disclosure">
    <summary>Update review status</summary>
    <div className="workspace-disclosure-content">
      <form onSubmit={async event => {
        event.preventDefault();
        if (transition && !locked && await onSubmit(event, transition)) setSelected("");
      }}>
        <fieldset disabled={locked}>
          <label>Status change
            <select value={selected} onChange={event => setSelected(event.target.value)} required>
              <option value="">Select a status change</option>
              {transitions.map(status => <option value={status} key={status}>{reviewTransitionLabels[status]}</option>)}
            </select>
          </label>
          {transition && <>
            <Field key={transition} name="reason" maxLength={2000} multiline>Reason</Field>
            <button>{reviewTransitionLabels[transition]}</button>
          </>}
        </fieldset>
      </form>
    </div>
  </details>;
}

function StatusHistory({ label, entries }: {
  label: string; entries: { id: string; toStatus: keyof typeof statusLabels; reason: string; recordedAt: string }[];
}) {
  if (!entries.length) return null;
  return <details><summary>{label}</summary><ul>{entries.map(entry => <li key={entry.id}>
    <time dateTime={entry.recordedAt}>{displayTime(entry.recordedAt)}</time>
    {" · "}{statusLabels[entry.toStatus]} · {entry.reason}
  </li>)}</ul></details>;
}
