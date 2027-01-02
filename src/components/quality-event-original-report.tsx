"use client";

import type { QualityEventIntake } from "@/lib/quality/events";

type Intake = Omit<QualityEventIntake, "createdAt" | "discoveredAt"> & {
  createdAt: string;
  discoveredAt: string;
};

function RecordedTime({ value }: { value: string }) {
  return <time dateTime={value}>{value.slice(0, 10)} {value.slice(11, 19)} UTC</time>;
}

export function QualityEventOriginalReport({ report }: { report: Intake }) {
  return <div className="module-section-stack">
    <h4>Original event report</h4>
    <dl className="quality-record-details">
      <dt>Type and severity</dt>
      <dd>{report.type.replaceAll("_", " ")} · {report.severity}</dd>
      <dt>Source</dt>
      <dd>{report.source === "SYSTEM" ? "System-generated" : "Manually reported"}</dd>
      <dt>Recorded by</dt>
      <dd>{report.reporterName || "Recorded user"}</dd>
      <dt>Discovered at</dt>
      <dd><RecordedTime value={report.discoveredAt} /></dd>
      <dt>Recorded at</dt>
      <dd><RecordedTime value={report.createdAt} /></dd>
      <dt>Description</dt>
      <dd>{report.description ?? "No description recorded."}</dd>
    </dl>
  </div>;
}
