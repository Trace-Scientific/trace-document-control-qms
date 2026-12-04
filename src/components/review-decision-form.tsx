"use client";

import { useState } from "react";

type Decision = "ACCEPT" | "REQUEST_CHANGES";

export function ReviewDecisionForm({ busy, onDecide }: { busy: boolean; onDecide: (decision: Decision, comment: string) => Promise<void> }) {
  const [comment, setComment] = useState("");
  const [decision, setDecision] = useState<Decision | "">("");
  return (
    <div className="approval-box">
      <strong>Your technical review decision</strong>
      <label>Decision
        <select value={decision} disabled={busy} onChange={event => setDecision(event.target.value as Decision | "")}>
          <option value="">Select a decision</option>
          <option value="ACCEPT">Complete technical review</option>
          <option value="REQUEST_CHANGES">Request changes</option>
        </select>
      </label>
      {decision && <small>{decision === "ACCEPT" ? "Accept this stage and advance the existing workflow." : "Return the revision to draft for correction."}</small>}
      <label>Required reviewer comment
        <textarea value={comment} maxLength={4000} disabled={busy} onChange={event => setComment(event.target.value)} />
      </label>
      <button type="button" className="primary-button" disabled={busy || !decision || !comment.trim()} onClick={() => { if (decision && comment.trim()) void onDecide(decision, comment); }}>
        {busy ? "Recording decision..." : decision === "REQUEST_CHANGES" ? "Return for changes" : "Record review decision"}
      </button>
    </div>
  );
}
