"use client";

import { useEffect, useRef, useState } from "react";
import { QaObjectiveReviews, type QaObjectiveWithReview } from "./qa-objective-reviews";
import { QaIndicators } from "./qa-indicators";
import { QaManagementReviewInput } from "./qa-management-review-input";
import { QaPerformanceReport } from "./qa-performance-report";
import { QaPerformance } from "./qa-performance";
import { QaPlanActions } from "./qa-plan-actions";

type Plan = {
  periodType: string; id: string; planNumber: string; title: string;
  periodStart: string; periodEnd: string; status: string; lockVersion: number;
};
type Detail = Plan & { objectives: QaObjectiveWithReview[]; canRecordObjectiveReviews: boolean };
const labels: Record<string, string> = {
  DRAFT: "Draft", IN_REVIEW: "In review", APPROVED: "Approved", CANCELLED: "Cancelled", CLOSED: "Closed",
};

export function QaPlanWorkspace({ initialPlanId }: { initialPlanId?: string } = {}) {
  const [performanceRevision, setPerformanceRevision] = useState(0);
  const [performanceOpened, setPerformanceOpened] = useState(false);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [selected, setSelected] = useState(initialPlanId ?? "");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const planHeading = useRef<HTMLHeadingElement>(null);
  const focusPlan = useRef(false);
  const activePlan = detail?.id === selected ? detail : null;

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/qa/plans", { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw Error(response.status === 403 ? "QA read permission required" : "Unable to load QA plans");
        return response.json();
      }).then(body => {
        if (controller.signal.aborted) return;
        setPlans(body.data);
        setError("");
      }).catch(problem => {
        if (!controller.signal.aborted) setError(problem.message);
      }).finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [revision]);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    fetch("/api/qa/plans/" + encodeURIComponent(selected), { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw Error("Unable to load selected plan");
        return response.json();
      }).then(body => {
        if (controller.signal.aborted) return;
        setDetail(body.data);
        setDetailError("");
      }).catch(problem => {
        if (!controller.signal.aborted) setDetailError(problem.message);
      });
    return () => controller.abort();
  }, [selected, revision]);

  useEffect(() => {
    if (!activePlan || loading || error || !focusPlan.current) return;
    focusPlan.current = false;
    planHeading.current?.focus();
  }, [activePlan, loading, error]);

  function openPlan(id: string, navigate = false) {
    if (id === selected) {
      if (navigate) {
        if (activePlan) planHeading.current?.focus();
        else focusPlan.current = true;
      }
      return;
    }
    focusPlan.current = navigate;
    setDetail(null);
    setDetailError("");
    setSelected(id);
  }

  function refreshDetail() {
    setDetail(null);
    setDetailError("");
    setRevision(value => value + 1);
  }

  return <section className="client-billing-center">
    <h1>Quality Assurance Program</h1>
    <button type="button" disabled={loading} onClick={() => { setLoading(true); refreshDetail(); }}>Refresh plans</button>
    {loading ? <p role="status">Loading QA plans…</p> : error ? <p role="alert">{error}</p> : <>
      <h2>QA plans</h2>
      {plans.length === 0 && !activePlan && !selected ? <p>No QA plans recorded.</p> : <label>Choose a plan
        <select value={selected} onChange={event => openPlan(event.target.value)}>
          <option value="">Select a QA plan</option>
          {selected && !plans.some(plan => plan.id === selected) && <option value={selected}>
            {activePlan ? `${activePlan.planNumber} — ${activePlan.title}` : "Selected QA plan"}
          </option>}
          {plans.map(plan => <option key={plan.id} value={plan.id}>
            {plan.planNumber} — {plan.title} [{plan.periodType}] ({labels[plan.status] ?? plan.status})
          </option>)}
        </select>
      </label>}
      <details className="workspace-disclosure" onToggle={event => {
        if (event.currentTarget.open) setPerformanceOpened(true);
      }}>
        <summary>Compare QA program performance</summary>
        {performanceOpened && <div className="workspace-disclosure-content">
          <QaPerformance revision={revision + performanceRevision} onOpenPlan={id => openPlan(id, true)} />
        </div>}
      </details>
    </>}
    {detailError && <p role="alert">{detailError}</p>}
    {!loading && !error && selected && !activePlan && !detailError && <p role="status">Loading selected plan…</p>}
    {!loading && !error && activePlan && <>
      <section>
        <h2 ref={planHeading} tabIndex={-1}>{activePlan.title}</h2>
        <p>{activePlan.planNumber} · {labels[activePlan.status] ?? activePlan.status}</p>
        <p>{activePlan.periodStart} to {activePlan.periodEnd}</p>
        <QaPerformanceReport key={activePlan.id} plan={activePlan} />
        {["APPROVED", "CLOSED"].includes(activePlan.status) &&
          <QaManagementReviewInput key={activePlan.id} plan={activePlan} />}
        <QaObjectiveReviews key={activePlan.id} planId={activePlan.id} objectives={activePlan.objectives}
          canRecord={activePlan.canRecordObjectiveReviews} onSaved={() => setRevision(value => value + 1)} />
      </section>
      <QaIndicators key={activePlan.id} plan={activePlan} onSaved={() => setRevision(value => value + 1)}
        onPerformanceChanged={() => setPerformanceRevision(value => value + 1)} />
    </>}
    {!loading && !error && <QaPlanActions parents={plans} key={selected} plan={activePlan} onSaved={refreshDetail} />}
  </section>;
}
