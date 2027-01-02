"use client";

import { useEffect, useState } from "react";

type Report<Row> = { rows: Row[]; asOf: string };
type ReportRequest = { url: string };
type ReportResult<Row> = {
  request: ReportRequest;
  ledgerRevision: number;
  report: Report<Row> | null;
};

export function usePlatformReceivablesReport<Row>(ledgerRevision: number) {
  const [request, setRequest] = useState<ReportRequest | null>(null);
  const [result, setResult] = useState<ReportResult<Row> | null>(null);
  const settled = result && result.request === request && result.ledgerRevision === ledgerRevision;
  const report = result?.request.url === request?.url ? result?.report ?? null : null;

  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    async function load(request: ReportRequest) {
      let report: Report<Row> | null = null;
      try {
        const response = await fetch(request.url, {
          credentials: "same-origin", cache: "no-store", signal: controller.signal,
        });
        if (response.ok) {
          const body = await response.json();
          if (Array.isArray(body.data) && typeof body.asOf === "string") {
            report = { rows: body.data, asOf: body.asOf };
          }
        }
      } catch {
        // A failed request settles with no current report.
      }
      if (!controller.signal.aborted) setResult({ request, ledgerRevision, report });
    }
    void load(request);
    return () => controller.abort();
  }, [request, ledgerRevision]);

  return {
    report,
    busy: Boolean(request && !settled),
    failed: Boolean(settled && !report),
    refresh: (url: string) => setRequest({ url }),
    reset: () => {
      setRequest(null);
      setResult(null);
    },
  };
}
