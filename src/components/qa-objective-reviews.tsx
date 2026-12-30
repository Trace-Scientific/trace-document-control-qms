"use client";

import { useRef, useState, type FormEvent } from "react";
import type { ObjectiveReviewStatus, QaObjectiveRecord } from "@/lib/qa/objective-reviews";

export type QaObjectiveWithReview = QaObjectiveRecord & { reviewStatus: ObjectiveReviewStatus };
const statusLabels: Record<ObjectiveReviewStatus, string> = {
  NOT_OPEN: "Review pending plan approval",
  SCHEDULED: "Review scheduled",
  DUE: "Review due today",
  OVERDUE: "Review overdue",
  REVIEWED: "Review recorded",
  UNRECORDED: "Review unrecorded",
};
const phaseLabels: Record<string, string> = {
  PRE_ANALYTICAL: "Pre-analytical", ANALYTICAL: "Analytical", POST_ANALYTICAL: "Post-analytical", SYSTEM: "Quality system",
};
type ReviewFilter = "all" | "attention" | "unrecorded" | "recorded";

export function QaObjectiveReviews({ planId, objectives, canRecord, onSaved, initialObjectiveId }: {
  planId: string;
  objectives: QaObjectiveWithReview[];
  canRecord: boolean;
  initialObjectiveId?: string;
  onSaved: () => void;
}) {
  const [focusedId,setFocusedId]=useState(initialObjectiveId??"");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ReviewFilter>("all");
  const [reviewNotice, setReviewNotice] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  const search = query.trim().toLowerCase();
  const pending = objectives.filter(objective => !objective.review);
  const needsAttention = (objective: QaObjectiveWithReview) =>
    objective.reviewStatus === "OVERDUE" ? 0 : objective.reviewStatus === "DUE" ? 1 : 2;
  pending.sort((left, right) => needsAttention(left) - needsAttention(right));
  const ordered = [...pending, ...objectives.filter(objective => objective.review)];
  const rows = ordered.map(objective => {
    const phase = phaseLabels[objective.phase] ?? objective.phase;
    const matchesSearch = `${objective.title} ${objective.firstName} ${objective.lastName} ${phase}`.toLowerCase().includes(search);
    const matchesStatus = filter === "all" || (filter === "attention" && needsAttention(objective) < 2) ||
      (filter === "unrecorded" && !objective.review) || (filter === "recorded" && Boolean(objective.review));
    return { objective, phase, visible: (!focusedId||objective.id===focusedId) && matchesSearch && matchesStatus };
  });
  const visibleCount = rows.filter(row => row.visible).length;
  return <div className="qa-objective-reviews" role="region" aria-labelledby="qa-objective-heading">
    <h3 id="qa-objective-heading" ref={heading} tabIndex={-1}>Quality objectives</h3>
    {focusedId && <div><p role="status">{objectives.some(o=>o.id===focusedId)?"Showing the selected objective from the readiness report.":"Selected objective is unavailable on this plan."}</p><button type="button" onClick={()=>{setFocusedId("");setQuery("");setFilter("all");}}>Show all objectives</button></div>}
    {reviewNotice && <p role="status">{reviewNotice}</p>}
    {!focusedId && objectives.length > 0 && <div className="qa-objective-filters">
      <label>Find an objective
        <input ref={searchInput} type="search" value={query} placeholder="Objective, owner, or phase"
          onChange={event => setQuery(event.target.value)} />
      </label>
      <label>Review status
        <select value={filter} onChange={event => setFilter(event.target.value as ReviewFilter)}>
          <option value="all">All objectives</option>
          <option value="attention">Due or overdue</option>
          <option value="unrecorded">Unrecorded reviews</option>
          <option value="recorded">Recorded reviews</option>
        </select>
      </label>
      {(query || filter !== "all") && <button type="button" onClick={() => {
        setQuery("");
        setFilter("all");
        searchInput.current?.focus();
      }}>Clear objective filters</button>}
    </div>}
    {objectives.length === 0 ? <p>No objectives assigned.</p> : <>
      <p role="status">{visibleCount ? `Showing ${visibleCount} of ${objectives.length} objectives` : "No quality objectives match these filters."}</p>
      <ul className="qa-objective-list">
      {rows.filter(({objective})=>!focusedId||objective.id===focusedId).map(({ objective, phase, visible }) => <li key={objective.id} hidden={!visible}>
        <h4>{objective.title}</h4>
        <p>{phase} · {objective.firstName} {objective.lastName}</p>
        <p><strong>{statusLabels[objective.reviewStatus]}</strong> · Due <time dateTime={objective.reviewDueOn}>{objective.reviewDueOn}</time> (UTC)</p>
        {!objective.review && canRecord ? <RecordReview initiallyOpen={objective.id===focusedId} planId={planId} objectiveId={objective.id}
          description={objective.description} onSaved={moveFocus => {
            setReviewNotice(`Review saved for ${objective.title}.`);
            if (moveFocus) (searchInput.current??heading.current)?.focus();
            onSaved();
          }} /> : <details className="workspace-disclosure">
          <summary>{objective.review ? "View objective and review notes" : "View objective details"}</summary>
          <div className="workspace-disclosure-content">
            <p>{objective.description}</p>
            {objective.review && <>
              <p>{objective.review.reviewer} · <time dateTime={objective.review.reviewedAt}>{new Date(objective.review.reviewedAt).toLocaleString()}</time></p>
              <p className="qa-objective-notes">{objective.review.notes}</p>
            </>}
          </div>
        </details>}
      </li>)}
      </ul>
    </>}
  </div>;
}

function RecordReview({ planId, objectiveId, description, onSaved, initiallyOpen }: {
  planId: string;
  objectiveId: string;
  description: string;
  initiallyOpen?: boolean;
  onSaved: (moveFocus: boolean) => void;
}) {
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [saved, setSaved] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current || busy) return;
    const form = event.currentTarget;
    const hadFocus = form.contains(document.activeElement);
    const notes = new FormData(form).get("notes");
    saving.current = true;
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch(`/api/qa/plans/${planId}/objectives/${objectiveId}/review`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ notes }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Unable to save the review.");
      setSaved(true);
      onSaved(form.contains(document.activeElement) || (hadFocus && document.activeElement === document.body));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Unable to confirm the review.");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  if (saved) return null;
  return <details className="workspace-disclosure" open={initiallyOpen||undefined}><summary>Record objective review</summary>
    <div className="workspace-disclosure-content">
      <p>{description}</p>
      <form onSubmit={save}>
        <fieldset disabled={busy}><legend>Objective review</legend>
          <label>Review notes<textarea name="notes" required maxLength={4000} rows={3} /></label>
          <button>Save objective review</button>
        </fieldset>
      </form>
      {notice && <p role="alert">{notice}</p>}
      {busy && <p role="status">Saving objective review…</p>}
    </div>
  </details>;
}
