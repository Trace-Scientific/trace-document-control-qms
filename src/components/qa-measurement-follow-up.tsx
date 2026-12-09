import Link from "next/link";
import type { MeasurementFollowUp } from "@/lib/qa/measurement-follow-up";

export function QaMeasurementFollowUp({ event }: { event: MeasurementFollowUp }) {
  return <div>
    <p>
      <Link href={`/?qualityEvent=${encodeURIComponent(event.id)}#quality-event-workspace-heading`}>{event.eventNumber}</Link>
      {" · "}{event.status.replaceAll("_", " ")}{" · "}{event.severity}
      {" · Owner "}{event.ownerName ?? "Unassigned"}{" · Due "}{event.dueAt ?? "Unscheduled"}
      {event.closedAt && ` · Closed ${event.closedAt}`}
    </p>
    <details>
      <summary>Investigation and corrective actions</summary>
      {event.investigation
        ? <p>Root cause ({event.investigation.method.replaceAll("_", " ")}): {event.investigation.rootCause}</p>
        : <p>Investigation pending.</p>}
      {event.actions.length === 0 ? <p>No corrective or preventive actions recorded.</p> : <ul>
        {event.actions.map(action => <li key={action.id}>
          <strong>{action.actionType}</strong> {action.description}
          <p>{action.ownerName} · Due {action.dueAt} · {action.status}{action.overdue && " · Overdue"}</p>
          {action.status === "COMPLETED" && <p>Effectiveness: {action.effectiveness ?? "Pending verification"}</p>}
        </li>)}
      </ul>}
    </details>
  </div>;
}
