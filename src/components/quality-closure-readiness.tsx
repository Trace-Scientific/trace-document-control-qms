"use client";

import type { ReactNode } from "react";
import { closurePrerequisitesMet } from "@/lib/quality/event-workspace";
import type { QualityClosureReadiness as Readiness } from "@/lib/quality/closure";

export function QualityClosureReadiness({ readiness, canManage, busy, onOpenLifecycle, onOpenInvestigation, onOpenCapa, children }: {
  readiness: Readiness;
  canManage: boolean;
  busy: boolean;
  onOpenLifecycle: () => void;
  onOpenInvestigation: () => void;
  onOpenCapa: (actionId: string | null) => void;
  children: ReactNode;
}) {
  const ready = closurePrerequisitesMet(readiness);
  return <>
    <>
      <ul className="quality-closure-prerequisites">
        <li>
          <span>{readiness.status === "VERIFICATION" ? "Event in verification" : `Event must reach verification. Current status: ${readiness.status.replaceAll("_", " ").toLowerCase()}.`}</span>
          {readiness.status !== "VERIFICATION" && <button type="button" className="text-button" disabled={busy}
            onClick={onOpenLifecycle}>Open lifecycle</button>}
        </li>
        <li>
          <span>{readiness.hasInvestigation ? "Investigation evidence recorded" : "Investigation evidence required."}</span>
          {!readiness.hasInvestigation && <button type="button" className="text-button" disabled={busy}
            onClick={onOpenInvestigation}>Open investigation</button>}
        </li>
        <li>
          <span>{readiness.totalActions
            ? `${readiness.totalActions - readiness.openActions} of ${readiness.totalActions} CAPA actions completed`
            : "At least one CAPA action is required."}</span>
          {(!readiness.totalActions || readiness.openActions > 0) && <button type="button" className="text-button" disabled={busy}
            onClick={() => onOpenCapa(readiness.nextOpenActionId)}>{readiness.openActions > 0 ? "Open next incomplete action" : "Open CAPA actions"}</button>}
        </li>
        {readiness.totalActions > 0 && <li>
          <span>{readiness.totalActions - readiness.openActions - readiness.completedWithoutPass} of {readiness.totalActions} CAPA actions have a passing effectiveness check</span>
          {readiness.completedWithoutPass > 0 && <button type="button" className="text-button" disabled={busy}
            onClick={() => onOpenCapa(readiness.nextEffectivenessActionId)}>Open next effectiveness check</button>}
        </li>}
      </ul>
      {ready && <p role="status">{canManage ? "Prerequisites met. Review the signature statement to close the event." : "Closure prerequisites met."}</p>}
    </>
    {ready && canManage && children}
  </>;
}
