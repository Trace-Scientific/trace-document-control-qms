"use client";

import { type ReactNode, useEffect, useState } from "react";
import type { QualityClosureReadiness as Readiness } from "@/lib/quality/closure";

export function QualityClosureReadiness({ eventId, canManage, busy, onOpenLifecycle, onOpenInvestigation, onOpenCapa, children }: {
  eventId: string;
  canManage: boolean;
  busy: boolean;
  onOpenLifecycle: () => void;
  onOpenInvestigation: () => void;
  onOpenCapa: (actionId: string | null) => void;
  children: ReactNode;
}) {
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/quality/events/${eventId}/closure/readiness`, {
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
    }).then(async response => {
      if (!response.ok) throw new Error("Unable to load closure prerequisites");
      const body: { data: Readiness } = await response.json();
      if (!controller.signal.aborted) setReadiness(body.data);
    }).catch(() => {
      if (!controller.signal.aborted) setError("Unable to load closure prerequisites.");
    });
    return () => controller.abort();
  }, [eventId, revision]);

  function refresh() {
    setReadiness(null);
    setError("");
    setRevision(current => current + 1);
  }

  const ready = readiness?.status === "VERIFICATION" && readiness.hasInvestigation &&
    readiness.totalActions > 0 && readiness.openActions === 0 && readiness.completedWithoutPass === 0;

  return <>
    {error && <p role="alert">{error}</p>}
    {!readiness && !error && <p role="status">Checking closure prerequisites…</p>}
    {readiness && <>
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
    </>}
    <div><button type="button" className="secondary-button" onClick={refresh} disabled={busy || (!readiness && !error)}>Refresh prerequisites</button></div>
    {ready && canManage && children}
  </>;
}
