"use client";

import { useEffect, useRef, useState } from "react";
import type { AcceptanceCertificateDetails } from "@/lib/inventory/acceptance-certificate";
import { EvidenceDownloadButton } from "./evidence-download-button";

export function InventoryAcceptanceCertificate({ lotId, lotNumber, material, close }: {
  lotId: string;
  lotNumber: string;
  material?: string;
  close: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [certificate, setCertificate] = useState<AcceptanceCertificateDetails>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const endpoint = `/api/inventory/lots/${encodeURIComponent(lotId)}/acceptance-certificate`;

  useEffect(() => { heading.current?.focus(); }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(endpoint, { cache: "no-store", signal: controller.signal });
        const body = await response.json();
        if (!response.ok) {
          if (!controller.signal.aborted) setError(body.error ?? "Acceptance certificate could not be loaded.");
          return;
        }
        if (!controller.signal.aborted) setCertificate(body.data);
      } catch {
        if (!controller.signal.aborted) setError("Acceptance certificate could not be loaded.");
      }
    }
    void load();
    return () => controller.abort();
  }, [endpoint, attempt]);

  return <section className="card form-stack" aria-labelledby="lot-acceptance-certificate">
    <h3 id="lot-acceptance-certificate" ref={heading} tabIndex={-1}>Acceptance certificate for lot {lotNumber}</h3>
    {material && <p>{material}</p>}
    {error && <>
      <p role="alert">{error}</p>
      <div><button type="button" className="secondary-button" onClick={() => {
        setError("");
        setAttempt(value => value + 1);
      }}>Retry</button></div>
    </>}
    {!error && !certificate && <p role="status">Loading acceptance certificate…</p>}
    {certificate && <>
      <dl className="quality-record-details">
        <dt>Summary</dt><dd>{certificate.summary}</dd>
        <dt>Recorded by</dt><dd>{certificate.recordedBy}</dd>
        <dt>Recorded at (UTC)</dt><dd><time dateTime={certificate.recordedAt}>{certificate.recordedAt.slice(0, 19).replace("T", " ")}</time></dd>
      </dl>
      <EvidenceDownloadButton
        endpoint={`${endpoint}?download=1`}
        label="Download acceptance evidence"
        fallbackName="acceptance-evidence"
        errorMessage="Acceptance evidence could not be downloaded."
      />
    </>}
    <div><button type="button" className="secondary-button" onClick={close}>Close certificate</button></div>
  </section>;
}
