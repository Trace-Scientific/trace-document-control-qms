"use client";

import { useEffect, useState, type FormEvent } from "react";

type Person = { id: string; firstName: string; lastName: string };
type Parent = { id: string; title: string; planNumber: string; periodType: string; status: string };
type Plan = { id: string; status: string; lockVersion: number };
type Operation = "create" | "add-objective" | "transition";

export function QaPlanActions({ plan, parents, onSaved }: {
  plan: Plan | null;
  parents: Parent[];
  onSaved: (createdPlanId?: string) => void;
}) {
  const [periodType, setPeriodType] = useState("ANNUAL");
  const [people, setPeople] = useState<Person[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [canApprove, setCanApprove] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [action, setAction] = useState("");
  const [reason, setReason] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/qa/capabilities", { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) throw Error("Unable to load QA permissions");
      const { data } = await response.json();
      if (!controller.signal.aborted) {
        setCanManage(data.canManage === true);
        setCanApprove(data.canApprove === true);
      }
    }).catch(() => {
      if (!controller.signal.aborted) setNotice("Unable to load QA permissions");
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!canManage) return;
    const controller = new AbortController();
    fetch("/api/qa/personnel", { cache: "no-store", signal: controller.signal }).then(async response => {
      if (response.status === 403) return;
      if (!response.ok) throw Error("Unable to load personnel");
      const body = await response.json();
      if (!controller.signal.aborted) {
        setPeople(body.data);
        setTruncated(body.truncated);
      }
    }).catch(() => {
      if (!controller.signal.aborted) setNotice("Unable to load personnel");
    });
    return () => controller.abort();
  }, [canManage]);

  const canEditDraft = canManage && plan?.status === "DRAFT";
  const inReview = plan?.status === "IN_REVIEW";
  const canReview = inReview && (canApprove || canManage);

  async function submit(event: FormEvent<HTMLFormElement>, operation: Operation) {
    event.preventDefault();
    if (busy || (operation === "transition" && !action)) return;
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    const input = operation === "transition" ? { action, reason, expectedLockVersion: plan?.lockVersion } :
      operation === "add-objective" ? { ...data, expectedLockVersion: plan?.lockVersion } :
        { ...data, annualPlanId: data.annualPlanId || null };
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch("/api/qa/plans", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ operation, ...(operation === "create" ? {} : { planId: plan?.id }), input }),
      });
      const body = await response.json();
      if (!response.ok) throw Error(body.error ?? "Unable to save");
      form.reset();
      if (operation === "create") setPeriodType("ANNUAL");
      if (operation === "transition") {
        setAction("");
        setReason("");
      }
      setNotice(operation === "add-objective" ? "Objective assigned." : "Plan decision recorded.");
      onSaved(operation === "create" ? body.data.id : undefined);
    } catch (problem) {
      setNotice(problem instanceof Error ? problem.message : "Unable to confirm save. Refresh before retrying.");
    } finally {
      setBusy(false);
    }
  }

  function ownerField() {
    return <label>Responsible person
      <select name="ownerUserId" required defaultValue="">
        <option value="">Select active personnel</option>
        {people.map(person => <option key={person.id} value={person.id}>{person.firstName} {person.lastName}</option>)}
      </select>
    </label>;
  }

  if (!canManage && !canReview && !notice) return null;
  return <section aria-label="QA plan actions">
    {notice && <p role="status">{notice}</p>}
    {canEditDraft && <details className="workspace-disclosure">
      <summary>Assign quality objective</summary>
      <div className="workspace-disclosure-content">
        <form onSubmit={event => void submit(event, "add-objective")}>
          <fieldset disabled={busy}>
            <label>Title <input name="title" required maxLength={300} /></label>
            <label>Description <textarea name="description" required maxLength={4000} /></label>
            <label>Phase
              <select name="phase">
                <option value="PRE_ANALYTICAL">Pre-analytical</option>
                <option value="ANALYTICAL">Analytical</option>
                <option value="POST_ANALYTICAL">Post-analytical</option>
                <option value="SYSTEM">Quality system</option>
              </select>
            </label>
            {ownerField()}
            {truncated && <p>Showing the first 500 active personnel.</p>}
            <label>Review due <input name="reviewDueOn" type="date" required /></label>
            <button type="submit">Assign objective</button>
          </fieldset>
        </form>
      </div>
    </details>}
    {(canEditDraft || canReview) && <details key={plan?.status} className="workspace-disclosure">
      <summary>{canEditDraft ? "Submit or cancel draft" : "Review plan"}</summary>
      <div className="workspace-disclosure-content">
        <form onSubmit={event => void submit(event, "transition")}>
          <fieldset disabled={busy}>
            <label>Decision
              <select required value={action} onChange={event => {
                setAction(event.target.value);
                setReason("");
              }}>
                <option value="">Select a decision</option>
                {canEditDraft && <option value="SUBMIT">Submit for review</option>}
                {inReview && canApprove && <>
                  <option value="APPROVE">Approve</option>
                  <option value="RETURN">Return for correction</option>
                </>}
                {canManage && <option value="CANCEL">Cancel plan</option>}
              </select>
            </label>
            {action && <>
              <label>Reason
                <textarea required maxLength={2000} value={reason} onChange={event => setReason(event.target.value)} />
              </label>
              <button type="submit">Record decision</button>
            </>}
          </fieldset>
        </form>
      </div>
    </details>}
    {canManage && <details className="workspace-disclosure">
      <summary>Create QA plan</summary>
      <div className="workspace-disclosure-content">
        <form onSubmit={event => void submit(event, "create")}>
          <fieldset disabled={busy}>
            <label>Plan number <input name="planNumber" required maxLength={100} /></label>
            <label>Title <input name="title" required maxLength={300} /></label>
            <label>Program type
              <select name="periodType" value={periodType} onChange={event => setPeriodType(event.target.value)}>
                <option value="ANNUAL">Annual</option>
                <option value="MONTHLY">Monthly</option>
                <option value="CUSTOM">Custom</option>
              </select>
            </label>
            {periodType === "MONTHLY" && <label>Annual program (optional)
              <select name="annualPlanId" defaultValue="">
                <option value="">Independent monthly program</option>
                {parents.filter(parent => parent.periodType === "ANNUAL" &&
                  ["DRAFT", "IN_REVIEW", "APPROVED"].includes(parent.status)).map(parent =>
                  <option key={parent.id} value={parent.id}>{parent.planNumber} — {parent.title}</option>
                )}
              </select>
            </label>}
            <label>Start date <input name="periodStart" type="date" required /></label>
            <label>End date <input name="periodEnd" type="date" required /></label>
            {ownerField()}
            {truncated && <p>Showing the first 500 active personnel.</p>}
            <button type="submit">Create plan</button>
          </fieldset>
        </form>
      </div>
    </details>}
  </section>;
}
