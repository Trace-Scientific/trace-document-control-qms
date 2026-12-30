"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { loadWorkspaceRecords, submitWorkspaceChange } from "@/lib/workspace-submission";

type Employee = {
  id: string;
  employeeNumber: string;
  firstName: string;
  lastName: string;
  status: "ACTIVE" | "INACTIVE" | "TERMINATED";
};

export function usePersonnelEvidenceWorkspace<RecordType>(
  kind: "credential" | "qualification",
  canManage: boolean,
) {
  const endpoint = `/api/personnel/${kind}s`;
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [records, setRecords] = useState<RecordType[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [pending, setPending] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [refreshRequired, setRefreshRequired] = useState(false);
  const [attachmentPending, setAttachmentPending] = useState(false);
  const [pickerVersion, setPickerVersion] = useState(0);
  const submitting = useRef(false);
  const writesDisabled = Boolean(pending) || loading || loadError || refreshRequired;

  const load = useCallback((signal?: AbortSignal) => Promise.allSettled([
    loadWorkspaceRecords<Employee>("/api/personnel", signal),
    loadWorkspaceRecords<RecordType>(endpoint, signal),
  ]).then(([people, evidence]) => {
    if (signal?.aborted) return false;
    if (people.status === "fulfilled") setEmployees(people.value);
    if (evidence.status === "fulfilled") setRecords(evidence.value);
    const loaded = people.status === "fulfilled" && evidence.status === "fulfilled";
    setLoadError(!loaded);
    setLoading(false);
    return loaded;
  }), [endpoint]);

  useEffect(() => {
    const request = new AbortController();
    void load(request.signal);
    return () => request.abort();
  }, [load]);

  function retryLoad() {
    setLoading(true);
    setLoadError(false);
    void load();
  }

  async function record(form: HTMLFormElement, input: object, success: string) {
    if (!canManage || writesDisabled || attachmentPending || submitting.current) return;
    submitting.current = true;
    setPending(`Recording ${kind}…`);
    setNotice("");
    setError("");
    try {
      const result = await submitWorkspaceChange(endpoint, input, `The ${kind} could not be recorded.`);
      if (result.status === "rejected") {
        setError(result.message);
        return;
      }
      if (result.status === "unconfirmed") {
        setRefreshRequired(true);
        setError(`The save could not be confirmed. Reload the page and check the ${kind} records before retrying.`);
        return;
      }

      form.reset();
      setPickerVersion((current) => current + 1);
      setPending(`Refreshing ${kind} records…`);
      if (await load()) {
        setNotice(success);
      } else {
        setRefreshRequired(true);
        setNotice(`${success} The records could not be refreshed. Reload the page to see the saved change.`);
      }
      return true;
    } finally {
      submitting.current = false;
      setPending("");
    }
  }

  return {
    employees, records, loading, loadError, retryLoad, refreshRequired,
    status: pending || (loading ? `Loading ${kind} records…` : notice),
    error, writesDisabled, attachmentPending, setAttachmentPending, pickerVersion, record,
  };
}
