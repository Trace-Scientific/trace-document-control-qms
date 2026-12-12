"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import styles from "../page.module.css";

export default function ResetPasswordPage() {
  const token = useRef("");
  const [ready, setReady] = useState(false);
  const [valid, setValid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const value = new URLSearchParams(window.location.hash.slice(1)).get("token");
    if (value && /^[A-Za-z0-9_-]{43}$/.test(value)) token.current = value;
    window.history.replaceState(null, "", window.location.pathname);
    setValid(Boolean(token.current));
    setReady(true);
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !token.current || done) return;
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") ?? "");
    if (password !== form.get("confirmation")) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/password-reset/complete", {
        method: "POST", cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: token.current, password }),
      });
      if (response.ok) {
        token.current = "";
        setDone(true);
      } else {
        setError(response.status === 503 ? "Password recovery is currently unavailable. Contact your administrator." : "Password reset could not be completed. Request a new recovery link if this link has expired.");
      }
    } catch {
      setError("Unable to connect. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main style={{ maxWidth: "32rem", margin: "3rem auto", padding: "1rem" }}>
      <form method="post" className={styles.loginCard} onSubmit={submit}>
        <div className={styles.loginHeading}>
          <h2>{done ? "Password updated" : "Choose a new password"}</h2>
          <p>{done ? "Sign in again using your new password." : "Use at least 12 characters."}</p>
        </div>
        {!ready ? <p role="status">Checking recovery link…</p> : !valid ? <p role="alert">Invalid recovery link. Request a new link from the login page.</p> : !done && <>
          <div className={styles.loginFields}>
            <label><span>New password</span><input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={1024} required disabled={busy} /></label>
            <label><span>Confirm new password</span><input name="confirmation" type="password" autoComplete="new-password" minLength={12} maxLength={1024} required disabled={busy} /></label>
          </div>
          {error && <p className={styles.error} role="alert">{error}</p>}
          <button type="submit" disabled={busy}>{busy ? "Updating…" : "Update password"}</button>
        </>}
        <Link href="/login">Return to login</Link>
      </form>
    </main>
  );
}
