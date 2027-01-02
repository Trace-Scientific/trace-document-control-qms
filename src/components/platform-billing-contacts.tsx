"use client";

import { useEffect, useState } from "react";
import { billingContactPurposeLabels, type BillingContact } from "@/lib/billing/client-contact-input";

type ContactsResult = { contacts: BillingContact[]; updatedAt: string | null };

export function PlatformBillingContacts({ customerAccountId, initiallyOpen = false }: {
  customerAccountId: string;
  initiallyOpen?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);

  return <details className="workspace-disclosure" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary id={initiallyOpen ? "focused-billing-contacts" : undefined}>Billing contacts</summary>
    {open && <div className="workspace-disclosure-content">
      <SavedContacts customerAccountId={customerAccountId} />
    </div>}
  </details>;
}

function SavedContacts({ customerAccountId }: { customerAccountId: string }) {
  const [data, setData] = useState<ContactsResult | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const url = `/api/platform/customers/${encodeURIComponent(customerAccountId)}/billing-contacts`;
    fetch(url, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error("Unable to load billing contacts");
        return (await response.json()).data as ContactsResult;
      })
      .then(result => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [customerAccountId, attempt]);

  if (error) return <>
    <p role="alert">Unable to load billing contacts.</p>
    <button type="button" onClick={() => {
      setError(false);
      setAttempt(previous => previous + 1);
    }}>Retry</button>
  </>;

  if (!data) return <p role="status">Loading billing contacts…</p>;

  return <>
    {data.contacts.length ? <ul>
      {data.contacts.map(contact => <li key={`${contact.email.toLowerCase()}:${contact.purpose}`}>
        <strong>{contact.name}</strong> · {billingContactPurposeLabels[contact.purpose]}
        <br />
        {contact.email}{contact.phone && <> · {contact.phone}</>}
      </li>)}
    </ul> : <p>No billing contacts saved.</p>}
    {data.updatedAt && <p>Last updated <time dateTime={data.updatedAt}>{new Date(data.updatedAt).toLocaleString()}</time>.</p>}
  </>;
}
