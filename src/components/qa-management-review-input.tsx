"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";

type Review = { id: string; reviewNumber: string; title: string };

export function QaManagementReviewInput({ plan, canOpenReview }: {
  plan: { id: string; periodStart: string; periodEnd: string };
  canOpenReview: boolean;
}) {
  const [reviews, setReviews] = useState<Review[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [recordedInputHref, setRecordedInputHref] = useState("");
  const submitting = useRef(false);
  const path = `/api/qa/plans/${plan.id}/management-review-input`;

  useEffect(() => {
    const controller = new AbortController();
    async function loadReviews() {
      try {
        const response = await fetch(path, { signal: controller.signal, cache: "no-store" });
        if (response.status === 401 || response.status === 403) return;
        if (!response.ok) throw new Error("Unable to load open reviews");
        const body = await response.json();
        if (!controller.signal.aborted) setReviews(body.data);
      } catch {
        if (!controller.signal.aborted) setMessage("Unable to load open management reviews.");
      }
    }
    void loadReviews();
    return () => controller.abort();
  }, [path]);

  async function recordInput(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const values = Object.fromEntries(new FormData(event.currentTarget));
    submitting.current = true;
    setBusy(true);
    setMessage("");
    setRecordedInputHref("");
    try {
      const response = await fetch(path, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      const body = await response.json();
      if (!response.ok) {
        setMessage(body.error ?? "Unable to record management review input.");
        return;
      }
      setMessage(body.data.created ? "QA performance added to the management review." : "This QA performance summary is already recorded.");
      if (canOpenReview && typeof values.managementReviewId === "string" && typeof body.data.id === "string") {
        const query = new URLSearchParams({ managementReview: values.managementReviewId, managementReviewInput: body.data.id });
        setRecordedInputHref(`/?${query}#operational-workspaces`);
      }
    } catch {
      setMessage("Unable to confirm submission. Retry to check the recorded summary.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  if (!reviews && !message) return null;
  return <details className="workspace-disclosure">
    <summary>Add QA performance to management review</summary>
    {reviews?.length === 0 && <p>No planned or in-progress management reviews are available.</p>}
    {!!reviews?.length && <form className="admin-form" onSubmit={event => void recordInput(event)}>
      <fieldset disabled={busy}>
        <legend>Quality metrics input</legend>
        <label>Management review<select name="managementReviewId" required defaultValue="">
          <option value="">Select management review</option>
          {reviews.map(review => <option key={review.id} value={review.id}>{review.reviewNumber} · {review.title}</option>)}
        </select></label>
        <label>Start date<input name="start" type="date" required min={plan.periodStart} max={plan.periodEnd} defaultValue={plan.periodStart}/></label>
        <label>End date<input name="end" type="date" required min={plan.periodStart} max={plan.periodEnd} defaultValue={plan.periodEnd}/></label>
        <button type="submit">{busy ? "Recording…" : "Add quality metrics"}</button>
      </fieldset>
    </form>}
    {message && <p role="status">{message}</p>}
    {recordedInputHref && <p><Link href={recordedInputHref} prefetch={false}>Open recorded review input</Link></p>}
  </details>;
}
