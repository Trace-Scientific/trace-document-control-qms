"use client";

import { useState } from "react";

export function EvidenceDownloadButton({ endpoint, label, fallbackName, errorMessage, accessibleLabel, method = "GET" }: {
  endpoint: string;
  label: string;
  fallbackName: string;
  errorMessage: string;
  accessibleLabel?: string;
  method?: "GET" | "POST";
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function download() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(endpoint, { credentials: "same-origin", method, cache: "no-store" });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        setError(body?.error ?? errorMessage);
        return;
      }

      const filename = response.headers.get("content-disposition")?.match(/filename="([a-zA-Z0-9._-]+)"/)?.[1];
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = filename ?? fallbackName;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError(errorMessage);
    } finally {
      setBusy(false);
    }
  }

  return <div>
    <button type="button" className="secondary-button" onClick={() => void download()} disabled={busy}
      aria-label={busy ? undefined : accessibleLabel}>
      {busy ? "Downloading…" : label}
    </button>
    {error && <p role="alert">{error}</p>}
  </div>;
}
