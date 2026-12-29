"use client";

import type { QualityEventWorkspaceData } from "@/lib/quality/event-workspace";

export function QualityClosureEvidence({ evidence }: { evidence: QualityEventWorkspaceData["closure"] }) {
  if(!evidence)return <p>Closure evidence is not available.</p>;
  return <div className="module-section-stack" aria-label="Immutable closure and electronic signature evidence">
    <h4>Closure & electronic-signature evidence</h4>
    <p>This is read-only historical evidence for the controlled final closure.</p>
    <dl>
      <dt>Event</dt><dd>{evidence.eventNumber}</dd>
      <dt>Closure reason</dt><dd>{evidence.closureReason}</dd>
      <dt>Closed / signed at</dt><dd>{new Date(evidence.signedAt).toLocaleString()}</dd>
      <dt>Signer</dt><dd>{evidence.signerName} · {evidence.signerEmail}</dd>
      <dt>Signature meaning</dt><dd>{evidence.meaning} — {evidence.meaningText}</dd>
      <dt>Reauthentication</dt><dd>{evidence.authenticationMethod} · {evidence.authenticationOutcome}</dd>
      <dt>Signature ID</dt><dd><code>{evidence.signatureId}</code></dd>
      <dt>Authentication event ID</dt><dd><code>{evidence.authenticationEventId}</code></dd>
      <dt>Signed payload SHA-256</dt><dd><code>{evidence.payloadHash}</code></dd>
    </dl>
  </div>;
}
