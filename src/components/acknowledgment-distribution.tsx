"use client";

import { useAcknowledgmentDistribution, type DistributionAudience, type DistributionDocument } from "./use-acknowledgment-distribution";

type Options = { roles: DistributionAudience[]; documents: DistributionDocument[] };

function isRoleOptions(data: unknown): data is Options {
  const options = data as Partial<Options> | null | undefined;
  return Array.isArray(options?.documents) && Array.isArray(options?.roles);
}

export function AcknowledgmentDistribution() {
  const { open, options, pending, error, notice, openPanel, closePanel, submit } = useAcknowledgmentDistribution(
    "/api/documents/acknowledgment-role-audience",
    isRoleOptions,
  );
  const busy = Boolean(pending);

  const hasEligibleAudience = options?.roles.some((role) => role.memberCount > 0);
  return (
    <>
      <button type="button" style={{ position: "fixed", right: 630, bottom: 24, zIndex: 80 }} onClick={openPanel}>
        Acknowledgment distribution
      </button>
      {open && (
        <div className="modal-backdrop" role="presentation">
          <div className="modal detail-modal" role="dialog" aria-modal="true" aria-labelledby="ack-distribution-title">
            <div className="modal-head">
              <div>
                <h2 id="ack-distribution-title">Acknowledgment distribution</h2>
                <p>Assign an exact effective version to all active members of an acknowledgment-enabled role.</p>
              </div>
              <button aria-label="Close acknowledgment distribution" disabled={busy} onClick={closePanel}>×</button>
            </div>
            <div className="detail-body">
              <div className={notice ? "notice" : undefined} role="status">{pending || notice}</div>
              {error && <div className="detail-error" role="alert">{error}</div>}
              {!busy && !options && <button type="button" onClick={openPanel}>Retry loading options</button>}
              {!busy && options && (!hasEligibleAudience || !options.documents.length) && (
                <p>An effective document and a role with eligible members are required.</p>
              )}
              {options && (
                <form className="approval-box" onSubmit={(event) => void submit(event, (data) => ({ roleId: String(data.get("roleId")) }))}>
                  <label>
                    Effective document version
                    <select disabled={busy} name="versionId" required defaultValue="">
                      <option value="" disabled>Select an effective version</option>
                      {options.documents.map((doc) => <option key={doc.versionId} value={doc.versionId}>{doc.documentNumber} · v{doc.revisionLabel} · {doc.title}</option>)}
                    </select>
                  </label>
                  <label>
                    Role audience
                    <select disabled={busy} name="roleId" required defaultValue="">
                      <option value="" disabled>Select a role</option>
                      {options.roles.map((role) => <option key={role.id} value={role.id} disabled={role.memberCount === 0}>{role.name} · {role.memberCount} active member{role.memberCount === 1 ? "" : "s"}</option>)}
                    </select>
                  </label>
                  <label>
                    Due date
                    <input disabled={busy} name="dueAt" type="datetime-local" required />
                  </label>
                  <button className="primary-button" type="submit" disabled={busy || !hasEligibleAudience || !options.documents.length}>Assign role audience</button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
