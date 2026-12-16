"use client";

import { useEffect, useRef, useState } from "react";
import { billingContactPurposeLabels, billingContactsInput, type BillingContact } from "@/lib/billing/client-contact-input";

type Data = { contacts: BillingContact[]; version: number };
type ContactSubmission = { body: string; expectedVersion: number };
type DraftContact = { key: string; contact: BillingContact };
const endpoint = "/api/billing/contacts";

function savedDraft(data: Data): DraftContact[] {
  return data.contacts.map((contact, index) => ({ key: `saved-${data.version}-${index}`, contact }));
}

export function ClientBillingContacts() {
  const [data, setData] = useState<Data | null>(null);
  const [draft, setDraft] = useState<DraftContact[]>([]);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [pending, setPending] = useState<ContactSubmission | null>(null);
  const [notice, setNotice] = useState("");
  const [savingContacts, setSavingContacts] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [reload, setReload] = useState(0);
  const nextKey = useRef(0);
  const focusContact = useRef<string | null>(null);
  const saving = useRef(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const busy = savingContacts || reloading;
  const editsLocked = busy || Boolean(pending);

  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) throw Error(response.status === 403 ? "Billing contact management permission required" : "Unable to load contacts");
      return (await response.json()).data as Data;
    }).then(value => {
      if (controller.signal.aborted) return;
      setData(value);
      setDraft(savedDraft(value));
      setConflict(false);
      setPending(null);
    }).catch(problem => { if (!controller.signal.aborted) setError(problem.message); })
      .finally(() => { if (!controller.signal.aborted) setReloading(false); });
    return () => controller.abort();
  }, [reload]);

  useEffect(() => {
    if (!focusContact.current) return;
    const editor = document.getElementById(`billing-contact-${focusContact.current}`);
    if (editor instanceof HTMLDetailsElement) {
      editor.open = true;
      editor.querySelector("input")?.focus();
    }
    focusContact.current = null;
  }, [draft]);

  const contacts = draft.map(row => row.contact);
  const dirty = Boolean(data && JSON.stringify(data.contacts) !== JSON.stringify(contacts));

  function change(key: string, patch: Partial<BillingContact>) {
    setDraft(current => current.map(row => row.key === key ? { ...row, contact: { ...row.contact, ...patch } } : row));
    setNotice("");
  }

  function addContact() {
    const key = "draft-" + nextKey.current++;
    focusContact.current = key;
    setDraft(current => [...current, { key, contact: { name: "", email: "", phone: null, purpose: "INVOICE_COPY" } }]);
    setNotice("");
  }

  async function save() {
    if (!data || busy || saving.current || pending || !dirty || conflict) return;
    const input = billingContactsInput.safeParse({ contacts, expectedVersion: data.version });
    if (!input.success) {
      const issue = input.error.issues[0];
      const index = issue.path[1];
      const row = typeof index === "number" ? draft[index] : undefined;
      if (row) {
        const editor = document.getElementById(`billing-contact-${row.key}`);
        if (editor instanceof HTMLDetailsElement) {
          editor.open = true;
          const field = editor.querySelector<HTMLInputElement>(`input[name="${String(issue.path[2])}"]`);
          field?.focus();
        }
      }
      setError(issue.code === "custom" ? issue.message : "Check the name and email address for each contact.");
      return;
    }
    await submit({ body: JSON.stringify(input.data), expectedVersion: data.version });
  }

  async function submit(submission: ContactSubmission) {
    if (saving.current || reloading) return;
    saving.current = true;
    setSavingContacts(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(endpoint, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: submission.body,
      });
      if (response.status === 409) {
        setPending(null);
        setConflict(true);
        return;
      }
      if (response.status >= 400 && response.status < 500 && response.status !== 408) {
        setPending(null);
        setError("Unable to save contacts.");
        return;
      }
      if (!response.ok) throw new Error("Save response unavailable");
      const value = (await response.json()).data as Data | undefined;
      if (value?.version !== submission.expectedVersion + 1 || !Array.isArray(value.contacts)) {
        throw new Error("Save response incomplete");
      }
      setData(value);
      setDraft(savedDraft(value));
      setPending(null);
      setNotice("Billing contacts saved.");
    } catch {
      setPending(submission);
    } finally {
      saving.current = false;
      setSavingContacts(false);
    }
  }

  return <section>
    <h2>Billing contacts</h2>
    {conflict && <p role="alert">Contacts changed elsewhere. Your edits are still here. Reload contacts to work from the latest version.</p>}
    {pending && <p role="alert">The save could not be confirmed. Retry the same submission or reload contacts to check the saved version.</p>}
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {data ? <>
      {draft.length === 0 && <p>No billing contacts.</p>}
      {draft.map(({ key, contact }) => <details key={key} id={`billing-contact-${key}`}
        name="billing-contact-editor" className="workspace-disclosure">
        <summary>{contact.name.trim() || "New contact"} · {billingContactPurposeLabels[contact.purpose]}{contact.email && <> · {contact.email}</>}</summary>
        <div className="workspace-disclosure-content">
          <fieldset disabled={editsLocked} aria-label="Contact details">
            <label>Name <input name="name" value={contact.name} maxLength={200} onChange={event => change(key, { name: event.target.value })} /></label>
            <label>Email <input name="email" type="email" value={contact.email} maxLength={254} onChange={event => change(key, { email: event.target.value })} /></label>
            <label>Phone <input name="phone" value={contact.phone ?? ""} maxLength={60} onChange={event => change(key, { phone: event.target.value || null })} /></label>
            <label>Purpose <select value={contact.purpose} onChange={event => change(key, { purpose: event.target.value as BillingContact["purpose"] })}>
              {Object.entries(billingContactPurposeLabels).map(([purpose, label]) => <option key={purpose} value={purpose}>{label}</option>)}
            </select></label>
            <button type="button" onClick={() => {
              setDraft(current => current.filter(row => row.key !== key));
              setNotice("");
              addButton.current?.focus();
            }}>Remove contact</button>
          </fieldset>
        </div>
      </details>)}
      <button type="button" ref={addButton} disabled={editsLocked || draft.length >= 20} onClick={addContact}>Add contact</button>
      {pending
        ? <button type="button" disabled={busy} onClick={() => void submit(pending)}>{savingContacts ? "Saving…" : "Retry same submission"}</button>
        : <button type="button" disabled={busy || !dirty || conflict} onClick={() => void save()}>{savingContacts ? "Saving…" : "Save contacts"}</button>}
      {dirty && !pending && <button type="button" disabled={busy} onClick={() => {
        setDraft(savedDraft(data)); setError(""); setNotice("");
      }}>Discard changes</button>}
    </> : !error && <p role="status">Loading contacts…</p>}
    {(pending || conflict || (!data && (error || reloading))) && <button type="button" disabled={busy} onClick={() => {
      if (dirty && !window.confirm("Replace the draft with the latest saved contacts?")) return;
      setReloading(true);
      setError("");
      setNotice("");
      setReload(value => value + 1);
    }}>{reloading ? "Reloading…" : "Reload contacts"}</button>}
  </section>;
}
