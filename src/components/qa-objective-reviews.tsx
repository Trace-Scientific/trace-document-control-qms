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

export function QaObjectiveReviews({ planId, objectives, canRecord, onSaved }: {
  planId: string;
  objectives: QaObjectiveWithReview[];
  canRecord: boolean;
  onSaved: () => void;
}) {
  const pending = objectives.filter(objective => !objective.review);
  const needsAttention = (objective: QaObjectiveWithReview) =>
    objective.reviewStatus === "OVERDUE" ? 0 : objective.reviewStatus === "DUE" ? 1 : 2;
  pending.sort((left, right) => needsAttention(left) - needsAttention(right));
  const ordered = [...pending, ...objectives.filter(objective => objective.review)];
  return <>
    <h3>Quality objectives</h3>
    {objectives.length === 0 ? <p>No objectives assigned.</p> : <ul>
      {ordered.map(objective => <li key={objective.id}>
        <h4>{objective.title}</h4>
        <p>{phaseLabels[objective.phase] ?? objective.phase} · {objective.firstName} {objective.lastName}</p>
        <p>{objective.description}</p>
        <p><strong>{statusLabels[objective.reviewStatus]}</strong> · Due <time dateTime={objective.reviewDueOn}>{objective.reviewDueOn}</time> (UTC)</p>
        {objective.review ? <div>
          <p>{objective.review.reviewer} · <time dateTime={objective.review.reviewedAt}>{new Date(objective.review.reviewedAt).toLocaleString()}</time></p>
          <p style={{ whiteSpace: "pre-wrap" }}>{objective.review.notes}</p>
        </div> : canRecord && <RecordReview planId={planId} objectiveId={objective.id} onSaved={onSaved} />}
      </li>)}
    </ul>}
  </>;
}

function RecordReview({ planId, objectiveId, onSaved }: { planId: string; objectiveId: string; onSaved: () => void }) {
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [saved, setSaved] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current || busy) return;
    const notes = new FormData(event.currentTarget).get("notes");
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
      onSaved();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Unable to confirm the review.");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  if (saved) return <p role="status">Objective review saved.</p>;
  return <details><summary>Record objective review</summary>
    <form onSubmit={save}>
      <fieldset disabled={busy}><legend>Objective review</legend>
        <label>Review notes<textarea name="notes" required maxLength={4000} rows={3} /></label>
        <button>Save objective review</button>
      </fieldset>
    </form>
    {notice && <p role="alert">{notice}</p>}
    {busy && <p role="status">Saving objective review…</p>}
  </details>;
}
