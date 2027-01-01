"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import styles from "./help-center.module.css";
import { billingInvoiceLink, billingSupportSubject, billingTransactionLink, parseTransactionSupportReference, invoicePaymentReference, money, type ClientInvoicePaymentSnapshot } from "./client-billing-format";
import { ClientInvoiceDetail } from "./client-invoice-detail";
import type { SettlementView } from "./client-settlement-detail";
import type { HelpSupportBillingInvoice, BillingTransactionReference } from "@/lib/platform/help-support-request";

type ArticleSummary = { slug: string; title: string; summary: string; categoryName: string; revisionNumber: number; publishedAt: string };
type ArticleDetail = ArticleSummary & { body: string; changeSummary: string };
type ManualSummary = { manualCode: string; manualName: string; version: string; effectiveAt: string; releaseNotes: string; publishedAt: string; releaseApplicability: unknown };
type ManualDetail = ManualSummary & { sections: { sectionCode: string; title: string; revisionNumber: number; body: string; changeSummary: string; displayOrder: number }[] };
type SupportHistoryItem = { id: string; subject: string; category: string; priority: string; status: "OPEN" | "ACKNOWLEDGED" | "CLOSED"; submittedAt: string; acknowledgedAt: string | null; closedAt: string | null; customerResolution: string | null; billingInvoice?: HelpSupportBillingInvoice; billingTransaction?: BillingTransactionReference };
type HelpRecommendation = { key:string; label:string; description:string; query:string; context:string; articleSlug:string };

const contextualSearch: Record<string, { label: string; query: string; articleSlug: string }> = {
  documents: { label: "Documents", query: "controlled document", articleSlug: "controlled-documents" },
  "review-queue": { label: "Review queue", query: "review approval", articleSlug: "review-queue-approvals" },
  administration: { label: "Administration", query: "administration", articleSlug: "tenant-administration" },
  records: { label: "Records", query: "records", articleSlug: "records-management" },
  personnel: { label: "Personnel", query: "personnel", articleSlug: "personnel-credentials-qualifications" },
  training: { label: "Training & competency", query: "training competency", articleSlug: "training-competency" },
  quality: { label: "Quality", query: "quality event CAPA", articleSlug: "quality-events" },
  laboratory: { label: "Laboratory operations", query: "laboratory equipment validation calibration", articleSlug: "equipment-operations" },
  reporting: { label: "Reporting & analytics", query: "reporting export", articleSlug: "governed-reporting" },
  billing: { label: "Billing & subscription", query: "billing", articleSlug: "billing-and-subscriptions" },
};

class PublishedArticleUnavailable extends Error {}

export function HelpCenter() {
  const [tab, setTab] = useState<"articles" | "manuals" | "support" | "history">("articles");
  const [query, setQuery] = useState("");
  const [articles, setArticles] = useState<ArticleSummary[]>([]);
  const [manuals, setManuals] = useState<ManualSummary[]>([]);
  const [article, setArticle] = useState<ArticleDetail | null>(null);
  const [manual, setManual] = useState<ManualDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [contextLabel, setContextLabel] = useState<string | null>(null);
  const [pageContext, setPageContext] = useState("help");
  const [supportError, setSupportError] = useState<string | null>(null);
  const [submittedRequestId, setSubmittedRequestId] = useState<string | null>(null);
  const [supportSubject, setSupportSubject] = useState("");
  const [supportInvoiceId, setSupportInvoiceId] = useState<string | null>(null);
  const [supportInvoice, setSupportInvoice] = useState<(ClientInvoicePaymentSnapshot & { id: string }) | null>(null);
  const [supportInvoiceError, setSupportInvoiceError] = useState(false);
  const [supportTransactionRef, setSupportTransactionRef] = useState<BillingTransactionReference | "invalid" | null>(null);
  const [supportTransaction, setSupportTransaction] = useState<SettlementView | null>(null);
  const [supportTransactionError, setSupportTransactionError] = useState(false);
  const transactionReady = supportTransactionRef === null || supportTransaction !== null;
  const [supportSubmitting, setSupportSubmitting] = useState(false);
  const [pendingSubmission, setPendingSubmission] = useState<string | null>(null);
  const supportInFlight = useRef(false);
  const [historyQuery, setHistoryQuery] = useState<{ requestId: string | null; invoiceId: string | null; before: string | null } | null>(null);
  const [historyCursors, setHistoryCursors] = useState<(string | null)[]>([]);
  const [nextHistoryCursor, setNextHistoryCursor] = useState<string | null>(null);
  const historyHeading = useRef<HTMLHeadingElement>(null);
  const [historyInvoice, setHistoryInvoice] = useState<HelpSupportBillingInvoice | null>(null);
  const invoiceOrigin = useRef<HTMLButtonElement | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [supportHistory, setSupportHistory] = useState<SupportHistoryItem[] | null>(null);
  const [recommendations, setRecommendations] = useState<HelpRecommendation[]>([]);

  async function loadArticles(search = "") {
    setError(null);
    const response = await fetch(`/api/help/articles?query=${encodeURIComponent(search)}`, { cache: "no-store" });
    if (!response.ok) throw new Error("Help articles could not be loaded.");
    const payload = await response.json() as { data: ArticleSummary[] };
    setArticles(payload.data);
  }

  useEffect(() => {
    void Promise.resolve().then(() => {
      const params = new URLSearchParams(window.location.search);
      const rawContext = params.get("context") ?? "help";
      const context = Object.hasOwn(contextualSearch, rawContext) ? contextualSearch[rawContext] : undefined;
      setPageContext(context ? rawContext : "help");
      const initialQuery = params.get("query")?.trim() || context?.query || "";
      const directArticle = params.get("article")?.trim() || context?.articleSlug || "";
      if (context) setContextLabel(context.label);
      const requestId = params.get("request");
      const requestedTab = params.get("tab");
      if (requestId !== null || requestedTab === "history") openHistory(requestId, requestId === null && rawContext === "billing" ? params.get("invoice") : null);
      else if (rawContext === "billing" && requestedTab === "support") {
        setTab("support");
        const invoiceId = params.get("invoice")?.toLowerCase() ?? null;
        const transaction = parseTransactionSupportReference(params);
        setSupportInvoiceId(invoiceId);
        setSupportTransactionRef(transaction);
        setSupportSubject(transaction && transaction !== "invalid"
          ? transaction.kind === "receipt" ? "Question about a payment receipt" : "Question about a credit memo"
          : billingSupportSubject(params.get("topic"), invoiceId));
      }
      if (initialQuery) setQuery(initialQuery);
      void loadArticles(initialQuery).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Help articles could not be loaded."));
      if (directArticle) void openArticle(directArticle).catch((reason: unknown) => {
        if (!(reason instanceof PublishedArticleUnavailable)) {
          setError(reason instanceof Error ? reason.message : "Contextual Help article could not be loaded.");
        }
      });
      void fetch(`/api/help/recommendations?context=${encodeURIComponent(context ? rawContext : "help")}`, { cache: "no-store" })
        .then(async (response) => {
          if (!response.ok) throw new Error("Role-aware Help recommendations could not be loaded.");
          return response.json() as Promise<{ data: HelpRecommendation[] }>;
        })
        .then((payload) => setRecommendations(payload.data))
        .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Role-aware Help recommendations could not be loaded."));
      void fetch("/api/help/manuals", { cache: "no-store" })
        .then(async (response) => {
          if (!response.ok) throw new Error("User manual releases could not be loaded.");
          return response.json() as Promise<{ data: ManualSummary[] }>;
        })
        .then((payload) => setManuals(payload.data))
        .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "User manual releases could not be loaded."));
    });
  }, []);

  function openHistory(requestId: string | null = null, invoiceId: string | null = null) {
    setArticle(null);
    setManual(null);
    setSupportHistory(null);
    setHistoryInvoice(null);
    invoiceOrigin.current = null;
    setHistoryError(null);
    setHistoryCursors([]);
    setNextHistoryCursor(null);
    setHistoryQuery({ requestId, invoiceId, before: null });
    setTab("history");
  }

  function navigateHistory(before: string | null, cursors: (string | null)[]) {
    if (!historyQuery) return;
    setSupportHistory(null);
    setHistoryError(null);
    setNextHistoryCursor(null);
    setHistoryCursors(cursors);
    setHistoryQuery({ ...historyQuery, before });
    historyHeading.current?.focus();
  }

  function openSubmittedRequest(id: string) {
    const url = new URL(window.location.href);
    url.searchParams.set("tab", "history");
    url.searchParams.set("request", id);
    url.searchParams.delete("invoice");
    url.searchParams.delete("transaction");
    url.searchParams.delete("transactionKind");
    window.history.replaceState(window.history.state, "", url);
    openHistory(id);
  }

  function showAllSupportRequests() {
    const url = new URL(window.location.href);
    if (url.searchParams.has("request") || url.searchParams.has("invoice") || url.searchParams.has("transaction") || url.searchParams.has("transactionKind")) {
      url.searchParams.delete("request");
      url.searchParams.delete("invoice");
      url.searchParams.delete("transaction");
      url.searchParams.delete("transactionKind");
      url.searchParams.set("tab", "history");
      window.history.replaceState(window.history.state, "", url);
    }
    openHistory();
  }

  useEffect(() => {
    if (tab === "history" && !historyInvoice) {
      (invoiceOrigin.current ?? historyHeading.current)?.focus();
      invoiceOrigin.current = null;
    }
  }, [tab, historyInvoice]);

  useEffect(() => {
    if (tab !== "history" || !historyQuery) return;
    const controller = new AbortController();
    const { requestId, invoiceId, before } = historyQuery;
    const params = requestId !== null ? new URLSearchParams({ id: requestId }) : invoiceId !== null ? new URLSearchParams({ invoiceId }) : new URLSearchParams();
    if (before) params.set("before", before);
    const path = "/api/help/support-requests" + (params.size ? "?" + params : "");
    void fetch(path, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (response.status === 400 || response.status === 404) throw new Error(before ? "This history page is unavailable. Return to the previous page or restart history." : invoiceId ? "This invoice is unavailable." : "This support request is unavailable.");
        if (!response.ok) throw new Error("Support request history could not be loaded.");
        return response.json() as Promise<{ data: SupportHistoryItem[]; nextBefore: string | null }>;
      })
      .then(payload => { if (!controller.signal.aborted) { setSupportHistory(payload.data); setNextHistoryCursor(payload.nextBefore ?? null); } })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setHistoryError(cause instanceof Error ? cause.message : "Support request history could not be loaded.");
      });
    return () => controller.abort();
  }, [tab, historyQuery]);

  useEffect(() => {
    if (supportInvoiceId === null) return;
    const controller = new AbortController();
    void fetch("/api/billing/invoices/" + encodeURIComponent(supportInvoiceId), { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error("Invoice unavailable");
        const payload = await response.json() as { data?: ClientInvoicePaymentSnapshot & { id: string } };
        if (payload.data?.id !== supportInvoiceId || !payload.data.invoiceNumber) throw new Error("Invoice unavailable");
        if (!controller.signal.aborted) setSupportInvoice(payload.data);
      })
      .catch(() => { if (!controller.signal.aborted) setSupportInvoiceError(true); });
    return () => controller.abort();
  }, [supportInvoiceId]);

  useEffect(() => {
    if (!supportTransactionRef || supportTransactionRef === "invalid" || !supportInvoiceId) return;
    const controller = new AbortController();
    void fetch("/api/billing/transactions/" + supportTransactionRef.kind + "/" + encodeURIComponent(supportTransactionRef.id),
      { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw Error("Transaction unavailable");
        const {data} = await response.json() as {data?: SettlementView};
        if (data?.id !== supportTransactionRef.id || data.kind !== supportTransactionRef.kind || data.invoiceId !== supportInvoiceId)
          throw Error("Transaction unavailable");
        if (!controller.signal.aborted) setSupportTransaction(data);
      }).catch(() => { if (!controller.signal.aborted) setSupportTransactionError(true); });
    return () => controller.abort();
  }, [supportInvoiceId, supportTransactionRef]);

  function clearBillingSupportContext() {
    const url = new URL(window.location.href);
    url.searchParams.delete("invoice");
    url.searchParams.delete("topic");
    url.searchParams.delete("transaction");
    url.searchParams.delete("transactionKind");
    window.history.replaceState(window.history.state, "", url);
    setSupportInvoiceId(null);
    setSupportInvoice(null);
    setSupportInvoiceError(false);
    setSupportTransactionRef(null);
    setSupportTransaction(null);
    setSupportTransactionError(false);
  }

  async function submitSupportRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (supportInFlight.current || (supportInvoiceId !== null && !supportInvoice) || !transactionReady) return;
    const formElement = event.currentTarget;
    supportInFlight.current = true;
    setSupportSubmitting(true);
    setSubmittedRequestId(null);
    setSupportError(null);
    let submission = pendingSubmission;
    try {
      if (!submission) {
        const form = new FormData(formElement);
        const userAgent = navigator.userAgent;
        const browserFamily = /Edg\//.test(userAgent) ? "Edge" : /Firefox\//.test(userAgent) ? "Firefox" : /Chrome\//.test(userAgent) ? "Chrome" : /Safari\//.test(userAgent) ? "Safari" : "Other";
        submission = JSON.stringify({
          submissionKey: crypto.randomUUID(),
          subject: String(form.get("subject") ?? ""),
          description: String(form.get("description") ?? ""),
          category: supportInvoice ? "BILLING" : String(form.get("category") ?? "GENERAL"),
          ...(supportInvoice ? { billingInvoiceId: supportInvoice.id } : {}),
          ...(supportTransaction ? {billingTransaction:{kind:supportTransaction.kind,id:supportTransaction.id}} : {}),
          priority: String(form.get("priority") ?? "NORMAL"),
          pageContext,
          browserFamily,
        });
      }
      const response = await fetch("/api/help/support-requests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: submission,
      });
      const body = await response.json().catch(() => null);
      if (response.status >= 400 && response.status < 500 && response.status !== 408) {
        const message = body?.error || "Support request could not be submitted.";
        setSupportError(pendingSubmission && response.status !== 409
          ? message + " Check My support requests before starting a new submission." : message);
        setPendingSubmission(null);
        return;
      }
      const id = body?.data?.id;
      if (!response.ok || typeof id !== "string" || !id) throw new Error("Support submission unconfirmed");

      formElement.reset();
      if (supportInvoice || (pageContext === "billing" && new URLSearchParams(window.location.search).has("topic"))) {
        clearBillingSupportContext();
      }
      setSupportSubject("");
      setPendingSubmission(null);
      setSubmittedRequestId(id);
    } catch {
      setPendingSubmission(submission);
      setSupportError(submission ? "Submission could not be confirmed. Retry the same request or check My support requests."
        : "Support request delivery is unavailable. Refresh the page and try again.");
    } finally {
      supportInFlight.current = false;
      setSupportSubmitting(false);
    }
  }

  async function openArticle(slug: string) {
    setError(null);
    const response = await fetch(`/api/help/articles/${encodeURIComponent(slug)}`, { cache: "no-store" });
    if (response.status === 404) throw new PublishedArticleUnavailable("This Help article is unavailable.");
    if (!response.ok) throw new Error("Help article could not be loaded.");
    const payload = await response.json() as { data: ArticleDetail };
    setArticle(payload.data);
  }

  async function openManual(item: ManualSummary) {
    setError(null);
    const response = await fetch(`/api/help/manuals/${encodeURIComponent(item.manualCode)}/releases/${encodeURIComponent(item.version)}`, { cache: "no-store" });
    if (!response.ok) throw new Error("User manual release could not be loaded.");
    const payload = await response.json() as { data: ManualDetail };
    setManual(payload.data);
  }

  const supportPayment = supportInvoice ? invoicePaymentReference(supportInvoice) : null;
  return (
    <main className={styles.shell}>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>TRACE QMS HELP</p>
          <h1>Help Center</h1>
          <p className={styles.muted}>Search published operational guidance or open a controlled user-manual release.</p>
          {contextLabel ? <p className={styles.context}>Showing guidance for: <strong>{contextLabel}</strong></p> : null}
        </div>
        <Link className={styles.back} href={pageContext === "billing" ? "/billing" : "/"}>
          {pageContext === "billing" ? "Return to billing" : "Return to QMS"}
        </Link>
      </header>

      <div className={styles.tabs} role="tablist" aria-label="Help Center content">
        <button className={`${styles.tab} ${tab === "articles" ? styles.active : ""}`} type="button" onClick={() => { setTab("articles"); setManual(null); }}>Help articles</button>
        <button className={`${styles.tab} ${tab === "manuals" ? styles.active : ""}`} type="button" onClick={() => { setTab("manuals"); setArticle(null); }}>Controlled user manual</button>
        <button className={`${styles.tab} ${tab === "support" ? styles.active : ""}`} type="button" onClick={() => { setTab("support"); setArticle(null); setManual(null); }}>Contact support</button>
        <button className={`${styles.tab} ${tab === "history" ? styles.active : ""}`} type="button" onClick={showAllSupportRequests}>My support requests</button>
      </div>

      {error && tab !== "support" && tab !== "history" ? <div className={styles.notice} role="alert">{error}</div> : null}

      {tab === "articles" && !article ? (
        <>
          {recommendations.length ? (
            <section className={styles.recommendations} aria-label="Recommended Help for your access">
              <div>
                <p className={styles.eyebrow}>RECOMMENDED FOR YOUR ACCESS</p>
                <h2>Relevant operating guidance</h2>
                <p className={styles.muted}>Suggestions are based only on the QMS permissions already assigned to your account. Help does not grant additional access.</p>
              </div>
              <div className={styles.recommendationGrid}>
                {recommendations.map((item) => (
                  <button key={item.key} type="button" className={styles.recommendationCard} onClick={() => { setQuery(item.query); void openArticle(item.articleSlug).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Contextual Help article could not be loaded.")); }}>
                    <strong>{item.label}</strong>
                    <span>{item.description}</span>
                  </button>
                ))}
              </div>
            </section>
          ) : null}
          <form className={styles.search} onSubmit={(event) => { event.preventDefault(); void loadArticles(query).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Search failed.")); }}>
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search published help articles" aria-label="Search help articles" />
            <button type="submit">Search</button>
          </form>
          {articles.length === 0 ? (
            <div className={styles.notice}>
              No published help article matched this context. Clear or broaden the search to see other published guidance.
            </div>
          ) : null}
          <div className={styles.grid}>
            {articles.map((item) => (
              <article className={styles.card} key={item.slug}>
                <button type="button" onClick={() => void openArticle(item.slug).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Article could not be loaded."))}>
                  <p className={styles.eyebrow}>{item.categoryName}</p>
                  <h2>{item.title}</h2>
                  <p>{item.summary}</p>
                  <p className={styles.meta}>Published revision {item.revisionNumber}</p>
                </button>
              </article>
            ))}
          </div>
        </>
      ) : null}

      {tab === "articles" && article ? (
        <article className={styles.detail}>
          <button type="button" className={styles.tab} onClick={() => setArticle(null)}>Back to articles</button>
          <p className={styles.eyebrow}>{article.categoryName}</p>
          <h2>{article.title}</h2>
          <p>{article.summary}</p>
          <p className={styles.meta}>Revision {article.revisionNumber} · {article.changeSummary}</p>
          <div className={styles.body}>{article.body}</div>
        </article>
      ) : null}

      {tab === "manuals" && !manual ? (
        <div className={styles.grid}>
          {manuals.map((item) => (
            <article className={styles.card} key={`${item.manualCode}-${item.version}`}>
              <button type="button" onClick={() => void openManual(item).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Manual could not be loaded."))}>
                <p className={styles.eyebrow}>CONTROLLED USER MANUAL</p>
                <h2>{item.manualName}</h2>
                <p>Version {item.version}</p>
                <p>{item.releaseNotes}</p>
                <p className={styles.meta}>Effective {new Date(item.effectiveAt).toLocaleDateString()}</p>
              </button>
            </article>
          ))}
        </div>
      ) : null}

      <section className={styles.detail} hidden={tab !== "support"}>
          <p className={styles.eyebrow}>SUPPORT REQUEST</p>
          <h2>Contact Trace QMS support</h2>
          <p className={styles.muted}>Describe the problem without including passwords, credentials, patient information, controlled document content, or other regulated record data.</p>
          {pageContext === "billing" && <p className={styles.muted}>Keep card and bank details out of the request.</p>}
          {(supportInvoiceId !== null || supportTransactionRef !== null) && <div className={styles.notice}>
            {supportInvoice ? <>
              <p>Invoice {supportInvoice.invoiceNumber} will be included.
                {" "}<a href={billingInvoiceLink(supportInvoice.id)} target="_blank" rel="noopener">Open invoice in Billing Center (new tab)</a>
              </p>
              {supportPayment && <p>Balance due {supportPayment.balance} · Due {supportPayment.due} UTC</p>}
            </>
              : supportInvoiceId !== null ? supportInvoiceError ? <p role="alert">This invoice reference is unavailable.</p> : <p role="status">Checking invoice reference…</p> : null}
            {supportTransactionRef !== null && (supportTransaction && supportInvoice ? <p>
              {supportTransaction.kind === "receipt" ? "Payment receipt" : "Credit memo"} {supportTransaction.id} will be included ·
              {" "}{money(supportTransaction.amountCents,supportTransaction.currency)} original; {money(supportTransaction.netAmountCents,supportTransaction.currency)} net applied ·
              {" "}<a href={billingTransactionLink(supportTransaction.kind,supportTransaction.id)} target="_blank" rel="noopener">Open transaction (new tab)</a>
            </p> : supportTransactionError || supportTransactionRef === "invalid" ? <p role="alert">This transaction reference is unavailable. Remove the reference to submit a general request.</p>
              : <p role="status">Checking transaction reference…</p>)}
            <button className={styles.tab} type="button" disabled={supportSubmitting || pendingSubmission !== null} onClick={() => {
              clearBillingSupportContext();
              setSupportError(null);
            }}>{supportTransactionRef ? "Remove invoice and transaction references" : "Remove invoice reference"}</button>
          </div>}
          {supportError ? <div className={styles.notice} role="alert">{supportError}</div> : null}
          {submittedRequestId && <div className={styles.notice} role="status">
            <p>Support request {submittedRequestId.slice(0, 8)} submitted successfully.</p>
            <button className={styles.tab} type="button" onClick={() => openSubmittedRequest(submittedRequestId)}>View submitted request</button>
          </div>}
          <form key={pageContext} className={styles.supportForm} onSubmit={submitSupportRequest}>
            <fieldset disabled={supportSubmitting || pendingSubmission !== null}>
              <label>Category<select name="category" disabled={supportInvoiceId !== null || supportTransactionRef !== null} defaultValue={pageContext === "billing" ? "BILLING" : "GENERAL"}><option value="GENERAL">General</option><option value="BILLING">Billing</option><option value="ACCESS">Access</option><option value="DOCUMENTS">Documents</option><option value="TRAINING">Training</option><option value="QUALITY">Quality</option><option value="LABORATORY">Laboratory</option><option value="REPORTING">Reporting</option><option value="TECHNICAL">Technical</option></select></label>
              <label>Priority<select name="priority" defaultValue="NORMAL"><option value="LOW">Low</option><option value="NORMAL">Normal</option><option value="HIGH">High</option></select></label>
              <label>Subject<input name="subject" value={supportSubject} onChange={event => setSupportSubject(event.target.value)} required minLength={3} maxLength={200} /></label>
              <label>Description<textarea name="description" required minLength={10} maxLength={4000} rows={8} /></label>
            </fieldset>
            <p className={styles.meta}>Safe diagnostic context included automatically: current QMS workspace and browser family only.</p>
            <button type="submit" disabled={supportSubmitting || (supportInvoiceId !== null && !supportInvoice) || !transactionReady}>{supportSubmitting ? "Submitting…" : pendingSubmission ? "Retry same request" : "Submit support request"}</button>
          </form>
      </section>

      {tab === "history" && historyInvoice && <section className={styles.detail}>
        <ClientInvoiceDetail key={historyInvoice.id} invoiceId={historyInvoice.id} invoiceNumber={historyInvoice.number}
          returnLabel="Back to support requests" onReturn={() => setHistoryInvoice(null)} showSupportActions={false} />
      </section>}
      {tab === "history" ? (
        <section className={styles.detail} hidden={historyInvoice !== null}>
          <p className={styles.eyebrow}>SUPPORT HISTORY</p>
          <h2 ref={historyHeading} tabIndex={-1}>My support requests</h2>
          <p className={styles.muted}>Requests submitted by your account are shown newest first, up to 100 per page. Internal Trace notes, platform audit details, and controlled support-access information are never displayed here.</p>
          {historyQuery && (historyQuery.requestId !== null || historyQuery.invoiceId !== null) && <button type="button" className={styles.tab} onClick={showAllSupportRequests}>View all support requests</button>}
          {historyQuery?.invoiceId && <p><a href={billingInvoiceLink(historyQuery.invoiceId)}>Back to invoice</a> · Showing requests for this invoice only.</p>}
          {historyError && <div className={styles.notice} role="alert">{historyError} <button type="button" className={styles.tab} onClick={() => navigateHistory(historyQuery?.before ?? null, historyCursors)}>Retry</button></div>}
          {supportHistory === null && !historyError ? <div className={styles.notice}>Loading your support requests…</div> : null}
          {supportHistory?.length === 0 ? <div className={styles.notice}>{historyQuery?.invoiceId ? "You have not submitted any requests for this invoice." : "You have not submitted any support requests."}</div> : null}
          <div className={styles.historyList}>
            {supportHistory?.map((item) => (
              <article className={styles.historyItem} key={item.id}>
                <div className={styles.historyHeader}><div><p className={styles.eyebrow}>{item.category} · {item.priority}</p><h3>{item.subject}</h3></div><span className={styles.statusBadge}>{item.status === "ACKNOWLEDGED" ? "Acknowledged" : item.status === "CLOSED" ? "Closed" : "Open"}</span></div>
                <p className={styles.meta}>Submitted {new Date(item.submittedAt).toLocaleString()}</p>
                {item.acknowledgedAt ? <p className={styles.meta}>Acknowledged {new Date(item.acknowledgedAt).toLocaleString()}</p> : null}
                {item.closedAt ? <p className={styles.meta}>Closed {new Date(item.closedAt).toLocaleString()}</p> : null}
                {item.customerResolution && <div>
                  <h4>Response from Trace QMS</h4>
                  <p style={{ whiteSpace: "pre-wrap" }}>{item.customerResolution}</p>
                </div>}
                {item.billingInvoice && item.billingTransaction && <p><a href={billingTransactionLink(item.billingTransaction.kind,item.billingTransaction.id)}>
                  Open linked {item.billingTransaction.kind === "receipt" ? "payment receipt" : "credit memo"}</a></p>}
                {item.billingInvoice && <button className={styles.tab} type="button"
                  onClick={event => {
                    invoiceOrigin.current = event.currentTarget;
                    setHistoryInvoice(item.billingInvoice ?? null);
                  }}>Open invoice {item.billingInvoice.number}</button>}
                <p className={styles.meta}>Request reference: {item.id.slice(0, 8)}</p>
              </article>
            ))}
          </div>
          {(historyCursors.length > 0 || nextHistoryCursor) && <nav aria-label="Support history pages">
            <button type="button" className={styles.tab} disabled={!historyCursors.length || (supportHistory === null && !historyError)}
              onClick={() => navigateHistory(historyCursors.at(-1) ?? null, historyCursors.slice(0, -1))}>Newer requests</button>
            <span> Page {historyCursors.length + 1} </span>
            <button type="button" className={styles.tab} disabled={!nextHistoryCursor || supportHistory === null}
              onClick={() => { if (nextHistoryCursor && historyQuery) navigateHistory(nextHistoryCursor, [...historyCursors, historyQuery.before]); }}>Older requests</button>
          </nav>}
        </section>
      ) : null}

      {tab === "manuals" && manual ? (
        <article className={styles.detail}>
          <button type="button" className={styles.tab} onClick={() => setManual(null)}>Back to releases</button>
          <p className={styles.eyebrow}>CONTROLLED USER MANUAL</p>
          <h2>{manual.manualName} — Version {manual.version}</h2>
          <p>{manual.releaseNotes}</p>
          <p className={styles.meta}>Effective {new Date(manual.effectiveAt).toLocaleDateString()}</p>
          {manual.sections.map((section) => (
            <section className={styles.section} key={`${section.sectionCode}-${section.revisionNumber}`}>
              <h3>{section.title}</h3>
              <p className={styles.meta}>Section revision {section.revisionNumber} · {section.changeSummary}</p>
              <div className={styles.body}>{section.body}</div>
            </section>
          ))}
        </article>
      ) : null}
    </main>
  );
}
