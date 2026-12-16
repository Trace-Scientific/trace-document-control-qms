"use client";
import { useState, type FormEvent } from "react";

export function RecoveryAdministration({ users, actions }: {
  users: Array<{ id: string; email: string; firstName: string; lastName: string; status: string }>;
  actions: Array<"verify" | "revoke" | "reset">;
}) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [selected, setSelected] = useState("");
  const user = users.find(item => item.id === selected && item.status === "ACTIVE");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !user) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    setBusy(true);
    setFeedback(null);
    try {
      const reset = values.get("action") === "reset";
      const response = await fetch(reset ? "/api/admin/recovery/reset" : "/api/admin/recovery", {
        method: "POST", headers: { "content-type": "application/json" }, cache: "no-store",
        body: JSON.stringify({ userId: user.id, expectedEmail: user.email, action: values.get("action"), reason: values.get("reason") }),
      });
      if (response.ok) {
        setFeedback({ ok: true, text: reset ? "Recovery instructions submitted for delivery." : "Recovery eligibility updated and audited." });
        form.reset();
        setSelected("");
      } else setFeedback({ ok: false, text: "Recovery action could not be completed. Check permissions and account eligibility." });
    } catch { setFeedback({ ok: false, text: "Result could not be confirmed. Review the audit trail before retrying." }); }
    finally { setBusy(false); }
  }
  if (!actions.length) return null;
  return <form className="template-form" onSubmit={submit}>
    <strong>Recovery email administration</strong>
    <p>Verify ownership independently before recording verification. Platform-linked accounts require a separate process.</p>
    <label>User<select required value={selected} onChange={event => { setSelected(event.target.value); setFeedback(null); }} disabled={busy}>
      <option value="">Select a user</option>
      {users.filter(item => item.status === "ACTIVE").map(item => <option key={item.id} value={item.id}>{item.firstName} {item.lastName} · {item.email}</option>)}
    </select></label>
    <label>Action<select name="action" required disabled={busy}>{actions.map(action => <option key={action} value={action}>{action === "verify" ? "Record verified email ownership" : action === "reset" ? "Send password reset link" : "Revoke recovery eligibility"}</option>)}</select></label>
    <label>Verification evidence or reason for recovery action<textarea name="reason" minLength={10} maxLength={500} required disabled={busy} /></label>
    <label><input type="checkbox" required disabled={busy} /> I confirm this action is authorized and the reason is accurate.</label>
    <button className="primary-button" type="submit" disabled={busy || !user}>{busy ? "Saving…" : "Submit recovery action"}</button>
    {feedback && <p role={feedback.ok ? "status" : "alert"} className={feedback.ok ? "detail-notice" : "detail-error"}>{feedback.text}</p>}
  </form>;
}
