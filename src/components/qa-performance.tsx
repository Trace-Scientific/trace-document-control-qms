"use client";

import { useEffect, useState } from "react";
import type { QaPerformanceRow, QaPeriodType } from "@/lib/qa/performance";

type Report = { data: QaPerformanceRow[]; asOf: string };

const periodLabels = { ANNUAL: "Annual", MONTHLY: "Monthly", CUSTOM: "Custom" };
const statusLabels = {
  DRAFT: "Draft", IN_REVIEW: "In review", APPROVED: "Approved", CLOSED: "Closed", CANCELLED: "Cancelled",
};

export function QaPerformance({ revision, onOpenPlan }: { revision: number; onOpenPlan: (id: string) => void }) {
  const [period, setPeriod] = useState<QaPeriodType | "">("");
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const path = period ? `/api/qa/performance?period=${period}` : "/api/qa/performance";
    async function load() {
      try {
        const response = await fetch(path, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Unable to load QA performance");
        const next: Report = await response.json();
        if (!controller.signal.aborted) {
          setReport(next);
          setError("");
        }
      } catch {
        if (!controller.signal.aborted) {
          setReport(null);
          setError("Unable to load QA performance");
        }
      }
    }
    void load();
    return () => controller.abort();
  }, [period, revision]);

  const showQuality = report?.data.some(row => row.quality !== null);
  return <section className="module-section-stack" aria-labelledby="qa-performance-heading">
    <h2 id="qa-performance-heading">QA performance</h2>
    <label>Program period
      <select value={period} onChange={event => {
        setReport(null);
        setError("");
        setPeriod(event.target.value as QaPeriodType | "");
      }}>
        <option value="">All periods</option>
        {Object.entries(periodLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>
    {error && <p role="alert">{error}</p>}
    {!report && !error && <p role="status">Loading QA performance…</p>}
    {report && report.data.length === 0 && <p>No QA programs match this period.</p>}
    {report && report.data.length > 0 && <>
      <p>{report.data.length} recent programs · As of {report.asOf} (UTC)</p>
      <div className="table-wrap"><table>
        <thead><tr>
          <th scope="col">Program</th><th scope="col">Period</th><th scope="col">Status</th>
          <th scope="col">Indicators</th><th scope="col">Meets target</th><th scope="col">Warning</th>
          <th scope="col">Outside limit</th><th scope="col">Recorded with no data</th>
          <th scope="col">Indicators without measurements</th><th scope="col">Overdue objective reviews</th>
          {showQuality && <><th scope="col">Open events</th><th scope="col">Open CAPA</th><th scope="col">Overdue CAPA</th><th scope="col">Completed CAPA</th></>}
        </tr></thead>
        <tbody>{report.data.map(row => <tr key={row.id}>
          <th scope="row"><button type="button" className="secondary-button" onClick={() => onOpenPlan(row.id)}>
            {row.planNumber} · {row.title}
          </button></th>
          <td>{periodLabels[row.periodType]}<br />{row.periodStart} to {row.periodEnd}</td>
          <td>{statusLabels[row.status]}
            {row.status === "APPROVED" && row.periodStart <= report.asOf && row.periodEnd >= report.asOf && " · Active period"}
            {row.status === "IN_REVIEW" && row.periodEnd < report.asOf && " · Period ended"}
          </td>
          <td>{row.indicatorCount}</td><td>{row.meetsTarget}</td><td>{row.warnings}</td><td>{row.outsideLimit}</td>
          <td>{row.noData}</td><td>{row.indicatorsWithoutMeasurements}</td><td>{row.overdueObjectiveReviews ?? "—"}</td>
          {showQuality && <><td>{row.quality?.openEvents}</td><td>{row.quality?.openActions}</td>
            <td>{row.quality?.overdueActions}</td><td>{row.quality?.completedActions}</td></>}
        </tr>)}</tbody>
      </table></div>
    </>}
  </section>;
}
