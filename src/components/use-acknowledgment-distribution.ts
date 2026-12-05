"use client";

import { useRef, useState, type FormEvent } from "react";
import { distributionDueAt, submitAcknowledgmentDistribution } from "@/lib/acknowledgments/distribution-submission";

export type DistributionDocument = {
  versionId: string;
  documentNumber: string;
  title: string;
  revisionLabel: string;
};

export type DistributionAudience = { id: string; name: string; memberCount: number };

export function useAcknowledgmentDistribution<Options extends { documents: DistributionDocument[] }>(
  endpoint: string,
  isOptions: (data: unknown) => data is Options,
) {
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<Options | null>(null);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const operationInProgress = useRef(false);

  async function loadOptions() {
    try {
      const response = await fetch(endpoint, { credentials: "same-origin", cache: "no-store" });
      const body = await response.json().catch(() => null);
      if (response.ok && isOptions(body?.data)) {
        setOptions(body.data);
        return "";
      }
      setOptions(null);
      return response.status === 403
        ? "Acknowledgment distribution requires document-distribution access."
        : "Distribution options could not be loaded.";
    } catch {
      setOptions(null);
      return "Unable to reach the server. Check your connection and try again.";
    }
  }

  async function openPanel() {
    if (operationInProgress.current) return;
    operationInProgress.current = true;
    setOpen(true);
    setOptions(null);
    setError("");
    if (!open) setNotice("");
    setPending("Loading distribution options…");
    try {
      setError(await loadOptions());
    } finally {
      operationInProgress.current = false;
      setPending("");
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>, getAudience: (form: FormData) => object) {
    event.preventDefault();
    if (operationInProgress.current || !options) return;

    const form = event.currentTarget;
    const data = new FormData(form);
    const document = options.documents.find((option) => option.versionId === data.get("versionId"));
    const dueAt = distributionDueAt(String(data.get("dueAt") ?? ""));
    setError("");
    setNotice("");
    if (!document || !dueAt) {
      setError("Select an effective document version and enter a valid due date.");
      return;
    }

    operationInProgress.current = true;
    setPending("Assigning acknowledgments…");
    try {
      const result = await submitAcknowledgmentDistribution(endpoint, {
        ...getAudience(data), versionId: document.versionId, dueAt,
      });
      if (result.status === "rejected") {
        setError(result.message);
        return;
      }
      if (result.status === "unconfirmed") {
        setError("The assignment outcome could not be confirmed. Check existing acknowledgments before retrying.");
        return;
      }

      form.reset();
      const description = `${document.documentNumber} v${document.revisionLabel}`;
      const receipt = `Created ${result.created} assignment${result.created === 1 ? "" : "s"} for ${description}. ${result.skippedExisting} already assigned.`;
      setPending("Refreshing distribution options…");
      const refreshError = await loadOptions();
      setNotice(refreshError ? `${receipt} Distribution options could not be refreshed.` : receipt);
    } finally {
      operationInProgress.current = false;
      setPending("");
    }
  }

  return { open, options, pending, error, notice, openPanel, closePanel: () => setOpen(false), submit };
}
