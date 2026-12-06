"use client";

import { useState } from "react";
import { useAcknowledgmentDistribution, type DistributionAudience, type DistributionDocument } from "./use-acknowledgment-distribution";

type Options = { sites: DistributionAudience[]; departments: DistributionAudience[]; documents: DistributionDocument[] };

function isOrganizationalOptions(data: unknown): data is Options {
  const options = data as Partial<Options> | null | undefined;
  return Array.isArray(options?.documents) && Array.isArray(options?.sites) && Array.isArray(options?.departments);
}

export function OrganizationalAcknowledgmentDistribution() {
  const [audienceType, setAudienceType] = useState<"SITE" | "DEPARTMENT">("SITE");
  const { open, options, pending, error, notice, openPanel, closePanel, submit } = useAcknowledgmentDistribution(
    "/api/documents/acknowledgment-organizational-audience",
    isOrganizationalOptions,
  );
  const busy = Boolean(pending);
  const audiences = audienceType === "SITE" ? options?.sites ?? [] : options?.departments ?? [];
  const hasEligibleAudience = audiences.some((audience) => audience.memberCount > 0);
  return <>
    <button type="button" style={{ position: "fixed", right: 1050, bottom: 24, zIndex: 80 }} onClick={openPanel}>Site/department distribution</button>
    {open && <div className="modal-backdrop" role="presentation"><div className="modal detail-modal" role="dialog" aria-modal="true" aria-labelledby="org-ack-title">
      <div className="modal-head"><div><h2 id="org-ack-title">Site / department acknowledgment distribution</h2><p>Assign an exact effective version to active acknowledgment-enabled members of an authoritative organizational audience.</p></div><button aria-label="Close organizational distribution" disabled={busy} onClick={closePanel}>×</button></div>
      <div className="detail-body"><div className={notice ? "notice" : undefined} role="status">{pending || notice}</div>{error && <div className="detail-error" role="alert">{error}</div>}
      {!busy && !options && <button type="button" onClick={openPanel}>Retry loading options</button>}
      {!busy && options && (!hasEligibleAudience || !options.documents.length) && (
        <p>An effective document and a {audienceType === "SITE" ? "site" : "department"} with eligible members are required.</p>
      )}
      {options && <form className="approval-box" onSubmit={(event) => void submit(event, (data) => ({ audienceType, audienceId: String(data.get("audienceId")) }))}>
        <label>Effective document version<select disabled={busy} name="versionId" required defaultValue=""><option value="" disabled>Select an effective version</option>{options.documents.map((doc) => <option key={doc.versionId} value={doc.versionId}>{doc.documentNumber} · v{doc.revisionLabel} · {doc.title}</option>)}</select></label>
        <label>Audience type<select disabled={busy} value={audienceType} onChange={(event) => setAudienceType(event.target.value as "SITE" | "DEPARTMENT")}><option value="SITE">Site</option><option value="DEPARTMENT">Department</option></select></label>
        <label>{audienceType === "SITE" ? "Site" : "Department"}<select disabled={busy} key={audienceType} name="audienceId" required defaultValue=""><option value="" disabled>Select audience</option>{audiences.map((audience) => <option key={audience.id} value={audience.id} disabled={audience.memberCount === 0}>{audience.name} · {audience.memberCount} eligible member{audience.memberCount === 1 ? "" : "s"}</option>)}</select></label>
        <label>Due date<input disabled={busy} name="dueAt" type="datetime-local" required /></label>
        <button className="primary-button" type="submit" disabled={busy || !hasEligibleAudience || !options.documents.length}>Assign audience</button>
      </form>}</div>
    </div></div>}
  </>;
}
