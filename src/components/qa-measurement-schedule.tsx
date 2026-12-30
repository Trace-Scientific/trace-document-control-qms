"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { MeasurementWindow, QaMeasurementSchedule, ScheduleWindow } from "@/lib/qa/measurement-schedule";

const statusLabels: Record<MeasurementWindow["status"], string> = {
  UPCOMING: "Upcoming", DUE: "Due today", OVERDUE: "Overdue",
  RECORDED: "Recorded", UNRECORDED: "Unrecorded",
};

export function QaIndicatorSchedule({ indicatorId, plan, revision, canRecord, onUseWindow, initialWindowEnd }: {
  indicatorId: string;
  initialWindowEnd?: string;
  plan: { periodStart: string; periodEnd: string; status: string };
  revision: number;
  canRecord: boolean;
  onUseWindow: (window: ScheduleWindow) => void;
}) {
  const initialYear=initialWindowEnd?Number(initialWindowEnd.slice(0,4)):null;
  const [year, setYear] = useState<number | null>(initialYear);
  const [focusedEnd,setFocusedEnd]=useState(initialWindowEnd??"");
  const [showAllWindows, setShowAllWindows] = useState(false);
  const [result, setResult] = useState<QaMeasurementSchedule | null>(null);
  const [error, setError] = useState("");
  const [loadedRevision, setLoadedRevision] = useState(-1);
  const refreshing = result !== null && revision !== loadedRevision;
  const min = Number(plan.periodStart.slice(0, 4));
  const max = Number(plan.periodEnd.slice(0, 4));

  useEffect(() => {
    const controller = new AbortController();
    const path = "/api/qa/indicators/" + indicatorId + "/schedule" + (year === null ? "" : "?year=" + year);
    fetch(path, { cache: "no-store", signal: controller.signal }).then(async response => {
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Unable to load the measurement schedule.");
      if (!controller.signal.aborted) {
        setResult(payload.data);
        setLoadedRevision(revision);
        setError("");
      }
    }).catch(problem => {
      if (!controller.signal.aborted) {
        setResult(null);
        setError(problem.message);
      }
    });
    return () => controller.abort();
  }, [indicatorId, year, revision]);

  function chooseYear(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = Number(new FormData(event.currentTarget).get("year"));
    if (!Number.isInteger(value) || value < min || value > max || value === (year ?? result?.year)) return;
    setResult(null);
    setError("");
    setYear(value);
    setFocusedEnd("");
  }

  const activePlan = plan.status === "APPROVED";
  const windows = (result?.windows ?? []).filter(window =>
    focusedEnd ? window.end===focusedEnd : !activePlan || showAllWindows || window.status === "DUE" || window.status === "OVERDUE",
  );

  return <section>
    <h3>Expected measurement windows</h3>
    {error && <p role="alert">{error}</p>}
    {!result && !error && <p role="status">Loading measurement schedule…</p>}
    {refreshing && <p role="status">Refreshing measurement coverage…</p>}
    {result && <>
      {min !== max && <form key={result.year} onSubmit={chooseYear}>
        <label>Window end year<input name="year" type="number" min={min} max={max} defaultValue={result.year} required /></label>
        <button>Show year</button>
      </form>}
      <p>Window dates are in UTC. Each measurement is due on the window’s final day.</p>
      {focusedEnd && <div><p role="status">{windows.length?"Showing the selected measurement window from the readiness report.":"Selected measurement window is unavailable on this schedule."}</p><button type="button" onClick={()=>{setFocusedEnd("");setShowAllWindows(true);}}>Show all windows in this year</button></div>}
      {!focusedEnd && activePlan && result.windows.length > 0 && <label>
        <input type="checkbox" checked={showAllWindows} onChange={event => setShowAllWindows(event.target.checked)} /> Show all windows
      </label>}
      {result.windows.length === 0 ? <p>No measurement windows end in {result.year}.</p> :
        windows.length === 0 ? <p>{focusedEnd?"No matching measurement window.":`No measurement windows are due or overdue in ${result.year}.`}</p> :
        <div className="table-wrap"><table>
          <caption>{focusedEnd ? "Selected measurement window" : activePlan && !showAllWindows ? "Due and overdue windows" : "Measurement windows"} ending in {result.year} · As of {result.asOf} UTC</caption>
          <thead><tr><th scope="col">Window</th><th scope="col">Status</th><th scope="col">Unrecorded days</th>
            {canRecord && <th scope="col">Measurement entry</th>}</tr></thead>
          <tbody>{windows.map(window => <tr key={window.start}>
            <th scope="row">{window.start} to {window.end}</th>
            <td>{statusLabels[window.status]}{window.hasNoData && " · Includes a no-data record"}</td>
            <td>{window.missingDays}</td>
            {canRecord && <td>{window.firstGap && (window.status === "DUE" || window.status === "OVERDUE") &&
              <button type="button" disabled={refreshing} aria-label={`Use unrecorded dates from ${window.firstGap.start} to ${window.firstGap.end}`}
                onClick={() => { if (window.firstGap) onUseWindow(window.firstGap); }}>Use unrecorded dates</button>}</td>}
          </tr>)}</tbody>
        </table></div>}
    </>}
  </section>;
}
