"use client";

import { useState, type FormEvent } from "react";

export type ReviewAssignmentCommand =
  | { operation: "DELEGATE" | "REASSIGN"; newAssigneeUserId: string; reason: string }
  | { operation: "CORRECT_LAST_REVIEW"; reason: string };

export type ReviewAssignmentResult =
  | { status: "saved" }
  | { status: "rejected" | "check-history"; message: string };

const actionLabels = {
  DELEGATE: "Delegate review",
  REASSIGN: "Reassign reviewer",
  CORRECT_LAST_REVIEW: "Correct final technical review",
};

type ReviewAssignmentAction = keyof typeof actionLabels;

export function ReviewAssignmentActions({ canDelegate, canReassign, correctionApprover, reviewers, busy, onSubmit }: {
  canDelegate: boolean;
  canReassign: boolean;
  correctionApprover?: string;
  reviewers: readonly { id: string; name: string }[];
  busy: boolean;
  onSubmit: (command: ReviewAssignmentCommand) => Promise<ReviewAssignmentResult>;
}) {
  const [action, setAction] = useState<ReviewAssignmentAction | "">("");
  const [feedback, setFeedback] = useState<Exclude<ReviewAssignmentResult, { status: "saved" }> | null>(null);
  const transferAvailable = reviewers.length > 0;
  const allowDelegate = canDelegate && transferAvailable;
  const allowReassign = canReassign && transferAvailable;
  const disabled = busy || feedback?.status === "check-history";
  if (!allowDelegate && !allowReassign && !correctionApprover) return null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || !action) return;
    const fields = new FormData(event.currentTarget);
    const reason = String(fields.get("reason") ?? "").trim();
    if (!reason) {
      setFeedback({ status: "rejected", message: "Enter a reason for the assignment change." });
      return;
    }
    const newAssigneeUserId = String(fields.get("reviewerId") ?? "");
    const result = await onSubmit(action === "CORRECT_LAST_REVIEW"
      ? { operation: action, reason }
      : { operation: action, newAssigneeUserId, reason });
    if (result.status === "saved") {
      setAction("");
      setFeedback(null);
    } else {
      setFeedback(result);
    }
  }

  return <details className="workspace-disclosure review-assignment-actions">
    <summary>Review assignment actions</summary>
    <div className="workspace-disclosure-content">
      <label>Action
        <select value={action} disabled={disabled} onChange={event => {
          setAction(event.target.value as ReviewAssignmentAction | "");
          setFeedback(null);
        }}>
          <option value="">Choose an action</option>
          {allowDelegate && <option value="DELEGATE">{actionLabels.DELEGATE}</option>}
          {allowReassign && <option value="REASSIGN">{actionLabels.REASSIGN}</option>}
          {correctionApprover && <option value="CORRECT_LAST_REVIEW">{actionLabels.CORRECT_LAST_REVIEW}</option>}
        </select>
      </label>
      {action && <form key={action} className="approval-box" onSubmit={submit}>
        {action === "CORRECT_LAST_REVIEW" ? <small>
          This cancels the outstanding technical review and opens final approval for {correctionApprover}. Completed reviews stay in the history.
        </small> : <label>New reviewer
          <select name="reviewerId" required disabled={disabled} defaultValue="">
            <option value="" disabled>Select a reviewer</option>
            {reviewers.map(reviewer => <option key={reviewer.id} value={reviewer.id}>{reviewer.name}</option>)}
          </select>
        </label>}
        <label>Reason for the audit record
          <textarea name="reason" required maxLength={4000} disabled={disabled} />
        </label>
        <button type="submit" className="primary-button" disabled={disabled}>
          {busy ? "Saving assignment change…" : actionLabels[action]}
        </button>
      </form>}
      {feedback && <div className="detail-error" role="alert">{feedback.message}</div>}
    </div>
  </details>;
}
