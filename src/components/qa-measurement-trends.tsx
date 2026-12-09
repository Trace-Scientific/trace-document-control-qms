"use client";

import { useState, type ReactNode } from "react";
import type { QaMeasurementHistoryEntry } from "@/lib/qa/measurement-records";

type Grouping = "month" | "quarter" | "year";

export function QaMeasurementTrends({ measurements, renderFollowUp }: {
  measurements: QaMeasurementHistoryEntry[];
  renderFollowUp: (measurement: QaMeasurementHistoryEntry) => ReactNode;
}) {
  const [grouping, setGrouping] = useState<Grouping>("month");
  const groups = new Map<string, QaMeasurementHistoryEntry[]>();
  const ordered = [...measurements].sort((a, b) => b.periodEnd.localeCompare(a.periodEnd));
  for (const measurement of ordered) {
    const year = measurement.periodEnd.slice(0, 4);
    const month = measurement.periodEnd.slice(5, 7);
    const quarter = Math.ceil(Number(month) / 3);
    const label = { month: `${year}-${month}`, quarter: `${year} Q${quarter}`, year }[grouping];
    const group = groups.get(label) ?? [];
    group.push(measurement);
    groups.set(label, group);
  }

  return <section>
    <h3>Measurement trends and history</h3>
    {measurements.length === 0 ? <p>No measurements recorded.</p> : <>
      <label>Group by period end
        <select value={grouping} onChange={event => setGrouping(event.target.value as Grouping)}>
          <option value="month">Month</option>
          <option value="quarter">Quarter</option>
          <option value="year">Year</option>
        </select>
      </label>
      <div className="table-wrap"><table>
        <thead><tr><th scope="col">Measurement period</th><th scope="col">Value</th><th scope="col">Classification</th>
          <th scope="col">Source and follow-up</th></tr></thead>
        {[...groups].map(([label, group]) => <tbody key={label}>
          <tr><th scope="rowgroup" colSpan={4}>{label}</th></tr>
          {group.map(measurement => <tr key={measurement.id}>
            <th scope="row">{measurement.periodStart} to {measurement.periodEnd}</th>
            <td>{measurement.value ?? "No data"}
              {measurement.denominator !== null && <><br />{measurement.numerator} / {measurement.denominator}</>}
            </td>
            <td>{measurement.classification.replaceAll("_", " ")}</td>
            <td>
              <details><summary>Source documentation</summary><p>{measurement.sourceNote}</p></details>
              {renderFollowUp(measurement)}
            </td>
          </tr>)}
        </tbody>)}
      </table></div>
    </>}
  </section>;
}
