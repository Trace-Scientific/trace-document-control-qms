"use client";

import { InvoiceScopedBillingSupport } from "./platform-support-intake-panel";
import { PlatformInvoiceCollections } from "./platform-invoice-collections";
import type { AccountingEvent, AccountingEventCursor } from "@/lib/platform/quickbooks-audit-events";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { downloadCommercialCsv, downloadCommercialCsvFile } from "@/lib/platform/commercial-csv";
import { formatReceivablesAmount, receivablesAgingColumns, type ReceivablesAgingRow, type ReceivablesInvoiceFilter } from "@/lib/platform/receivables-aging";
import type { InvoiceRegisterTotals } from "@/lib/platform/subscriptions";
import { manualSubscriptionWindow } from "@/lib/platform/manual-subscription-window";
import { invoiceVoidBlockers, type InvoiceVoidDisposition } from "@/lib/platform/invoice-void-disposition";
import type { InvoiceBillingSchedule } from "@/lib/platform/invoice-billing-schedule";
import { invoiceDueDateAfter, invoiceDueDatePresets, invoiceDueTimestamp } from "@/lib/billing/invoice-due-date";
import { submitWorkspaceChange } from "@/lib/workspace-submission";
import styles from "./platform-administration-shell.module.css";
import { PlatformCatalogAdministrationPanel } from "./platform-catalog-administration-panel";
import { PlatformPricingAnalysisPanel } from "./platform-pricing-analysis-panel";
import { PlatformLicenseEditor } from "./platform-license-editor";
import { BillingDatePreset } from "./billing-date-preset";
import { upcomingInvoiceDates } from "./client-billing-format";
import { ClientStatementPanel } from "./client-statement-panel";
import type { BillingAuditKind } from "./platform-audit-panel";
import { PlatformBillingActivity } from "./platform-billing-activity";
import { PlatformBillingContacts } from "./platform-billing-contacts";
import { PlatformCommercialLifecycle } from "./platform-commercial-lifecycle";
import { AccountingWorkspace, CustomerAccountingReconciliation } from "./platform-accounting-reconciliation";
import { PlatformCapacityEditor } from "./platform-capacity-editor";
import { InvoiceLedgerHistorySearch, useInvoiceLedgerHistory } from "./platform-invoice-ledger-history";
import { usePlatformReceivablesReport } from "./use-platform-receivables-report";
import { TraceQmsQuotePanel } from "./trace-qms-quote-panel";

type Customer={id:string;accountCode:string;displayName:string;legalName:string;status:string;organizationId:string|null};
type Plan={planVersionId:string;planId:string;planCode:string;planName:string;version:number;billingCadence:"MONTHLY"|"ANNUAL"|"CUSTOM"|null;currency:string|null;baseAmountCents:number|null;includedFullUsers:number|null;additionalUserRateCents:number|null;storageAllowanceGb:number|null;includedModules?:Array<{key:string;name:string;status:string}>};
type Subscription={id:string;customerAccountId:string;planVersionId:string;commercialProposalId:string|null;predecessorSubscriptionId:string|null;replacesCancelledSuccessorId?:string|null;cancelledSuccessorReplaceable?:boolean;contractedModules:Array<{key:string;name:string;status:string}>;status:"PENDING"|"ACTIVE"|"SUSPENDED"|"CANCELLED"|"EXPIRED";startsAt:string;endsAt:string|null;lockVersion:number;customerCode:string;customerName:string;planCode:string;planName:string;planVersion:number;contractBillingCadence:"MONTHLY"|"ANNUAL"|"CUSTOM"|null;contractCurrency:string|null;contractBaseAmountCents:number|null;contractIncludedFullUsers:number|null;contractAdditionalUserRateCents:number|null;contractStorageAllowanceGb:number|null;contractTermsNote:string|null;effectiveBillingCadence:"MONTHLY"|"ANNUAL"|"CUSTOM"|null;effectiveCurrency:string|null;effectiveBaseAmountCents:number|null;effectiveIncludedFullUsers:number|null;effectiveAdditionalUserRateCents:number|null;effectiveStorageAllowanceGb:number|null};
type Override={id:string;customerAccountId:string;customerCode:string;customerName:string;featureKey:string;featureName:string;decision:"ENABLE"|"DISABLE";effectiveFrom:string;effectiveTo:string|null;reason:string;createdAt:string};
type ActiveFeature={id:string;key:string;name:string;productId:string};
type SubscriptionStatus = Subscription["status"];

const contractBoundaryFormat = new Intl.DateTimeFormat("en", {
  dateStyle: "medium", timeStyle: "short", timeZone: "UTC",
});

const statusActions = {
  ACTIVE: "Activate",
  SUSPENDED: "Suspend",
  CANCELLED: "Cancel subscription",
  EXPIRED: "Mark expired",
} as const;

function money(currency:string|null,cents:number|null){
  if(!currency||cents===null) return "Not set";
  try{return new Intl.NumberFormat(undefined,{style:"currency",currency}).format(cents/100);}catch{return currency+" "+(cents/100).toFixed(2);}
}

function nextStatuses(status: SubscriptionStatus): (keyof typeof statusActions)[] {
  if(status==="PENDING") return ["ACTIVE","CANCELLED"];
  if(status==="ACTIVE") return ["SUSPENDED","CANCELLED","EXPIRED"];
  if(status==="SUSPENDED") return ["ACTIVE","CANCELLED","EXPIRED"];
  return [];
}

function contractedTerms(form: FormData) {
  const value = (name: string) => form.get(name)?.toString().trim() ?? "";
  const optionalInteger = (name: string) => value(name) === "" ? null : Number(value(name));
  return {
    contractBillingCadence: value("contractBillingCadence"),
    contractCurrency: value("contractCurrency").toUpperCase(),
    contractBaseAmountCents: Number(value("contractBaseAmountCents")),
    contractIncludedFullUsers: Number(value("contractIncludedFullUsers")),
    contractAdditionalUserRateCents: optionalInteger("contractAdditionalUserRateCents"),
    contractStorageAllowanceGb: optionalInteger("contractStorageAllowanceGb"),
    contractTermsNote: value("contractTermsNote") || null,
  };
}

export function PlatformSubscriptionsPanel({ customers, canManage, canManageEntitlements, focusedCustomerId, onOpenBillingAudit, showBillingContacts = false, canReviewSupport = false }: {
  customers: Customer[];
  canManage: boolean;
  canManageEntitlements: boolean;
  focusedCustomerId?: string;
  onOpenBillingAudit?: (customerId: string, kind: BillingAuditKind) => void;
  showBillingContacts?: boolean;
  canReviewSupport?: boolean;
}) {
  const [plans,setPlans]=useState<Plan[]>([]);
  const [onboardingCatalogOpened, setOnboardingCatalogOpened] = useState(false);
  const planSelector = useRef<HTMLSelectElement>(null);
  const [subscriptions,setSubscriptions]=useState<Subscription[]>([]);
  const [lifecycleFilter, setLifecycleFilter] = useState("ALL");
  const [customerFilter, setCustomerFilter] = useState(focusedCustomerId ?? "");
  const [inspectCustomerId, setInspectCustomerId] = useState(focusedCustomerId ?? "");
  const [entitlementFilter, setEntitlementFilter] = useState("ALL");
  const [inspection, setInspection] = useState<{customerAccountId:string;evaluatedAt:string;modules:Array<{featureKey:string;name:string;entitled:boolean;source:string;subscriptionId:string|null;planVersionId:string|null}>}|null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [inspectionError, setInspectionError] = useState("");
  async function inspectEntitlements() {
    if (!(focusedCustomerId ?? inspectCustomerId) || inspecting) return;
    setInspecting(true); setInspection(null); setInspectionError("");
    try {
      const response = await fetch("/api/platform/entitlements/inspect?customerAccountId=" + encodeURIComponent(focusedCustomerId ?? inspectCustomerId), { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Inspection failed.");
      setInspection(payload.data);
    } catch (error) {
      setInspectionError(error instanceof Error ? error.message : "Inspection failed.");
    } finally { setInspecting(false); }
  }
  const [statementOpened, setStatementOpened] = useState(false);
  const [ledgerRevision, setLedgerRevision] = useState(0);
  function refreshLedgerViews() {
    setLedgerRevision(revision => revision + 1);
  }
  const [activityOpened, setActivityOpened] = useState(false);
  const activityDisclosure = useRef<HTMLDetailsElement>(null);
  const statementDisclosure = useRef<HTMLDetailsElement>(null);
  const statementSummary = useRef<HTMLElement>(null);
  const [openedInvoice, setOpenedInvoice] = useState<OpenedBillingInvoice | null>(null);
  const billingReceivablesDisclosure = useRef<HTMLDetailsElement>(null);
  const invoiceOrigin = useRef<{ trigger: HTMLButtonElement; refresh?: () => void }>(null);
  function openBillingInvoice(id: string, source: OpenedBillingInvoice["source"], trigger: HTMLButtonElement, refresh?: () => void) {
    invoiceOrigin.current = { trigger, refresh };
    if (billingReceivablesDisclosure.current) billingReceivablesDisclosure.current.open = true;
    setOpenedInvoice(previous => ({ id, source, visit: (previous?.visit ?? 0) + 1 }));
  }
  function openScheduleInvoice(id: string, trigger: HTMLButtonElement, refresh: () => void) {
    openBillingInvoice(id, "schedule", trigger, refresh);
  }
  function closeBillingInvoice(restoreFocus: boolean) {
    setOpenedInvoice(null);
    if (restoreFocus) {
      invoiceOrigin.current?.refresh?.();
      if (openedInvoice?.source === "statement" && statementDisclosure.current) {
        statementDisclosure.current.open = true;
      }
      if (openedInvoice?.source === "activity" && activityDisclosure.current) {
        activityDisclosure.current.open = true;
      }
      const trigger = invoiceOrigin.current?.trigger;
      if (trigger?.isConnected) trigger.focus();
      else if (openedInvoice?.source === "statement") statementSummary.current?.focus();
    }
    invoiceOrigin.current = null;
  }
  const [asOf, setAsOf] = useState<number | null>(null);
  const [overrides,setOverrides]=useState<Override[]>([]);
  const [activeFeatures,setActiveFeatures]=useState<ActiveFeature[]>([]);
  const [error,setError]=useState<string|null>(null);
  const [notice, setNotice] = useState<{ message: string; scheduleId?: string; createdSubscriptionId?: string } | null>(null);
  const [contractDateError, setContractDateError] = useState("");
  const [subscriptionToReview, setSubscriptionToReview] = useState<{ id: string } | null>(null);
  const subscriptionHistoryId = useId();
  useEffect(() => {
    if (!subscriptionToReview) return;
    const heading = document.getElementById(`${subscriptionHistoryId}-${subscriptionToReview.id}`);
    heading?.focus();
    heading?.scrollIntoView({ block: "nearest" });
  }, [subscriptionHistoryId, subscriptionToReview]);
  const savedSubscription = subscriptions.find(item => item.id === notice?.createdSubscriptionId);
  function reviewSavedSubscription() {
    if (!savedSubscription) return;
    setCustomerFilter(savedSubscription.customerAccountId);
    setLifecycleFilter("ALL");
    setSubscriptionToReview({ id: savedSubscription.id });
  }
  const billingSchedulesId = useId();
  function openBillingSchedule(subscriptionId: string) {
    const group = document.getElementById(billingSchedulesId);
    const schedule = document.getElementById(`${billingSchedulesId}-${subscriptionId}`);
    if (!(group instanceof HTMLDetailsElement) || !(schedule instanceof HTMLDetailsElement)) return;
    group.open = true;
    schedule.open = true;
    const summary = schedule.querySelector("summary");
    summary?.focus();
    summary?.scrollIntoView({ block: "nearest" });
  }
  const [busy,setBusy]=useState(false);
  const [selectedCustomerId, setSelectedCustomerId] = useState(focusedCustomerId ?? "");
  const [selectedPlanVersionId, setSelectedPlanVersionId] = useState("");
  const [customTerms, setCustomTerms] = useState(false);
  const [useApprovedProposal, setUseApprovedProposal] = useState(false);
  const [approvedProposalId, setApprovedProposalId] = useState("");
  const [renewalId, setRenewalId] = useState("");
  const [replacementSuccessorId,setReplacementSuccessorId]=useState("");
  const [revokingOverrideId, setRevokingOverrideId] = useState("");
  const renewal = subscriptions.find(item => item.id === renewalId);
  const [statusDraft, setStatusDraft] = useState<{
    id: string; lockVersion: number; toStatus: keyof typeof statusActions;
  } | null>(null);
  const [refreshRequired, setRefreshRequired] = useState(false);
  const savingSubscription = useRef(false);
  const eligibleCustomers = customers.filter((customer) =>
    customer.organizationId && (customer.status === "ONBOARDING" || customer.status === "ACTIVE"),
  );
  const selectedCustomer = eligibleCustomers.find((customer) => customer.id === selectedCustomerId);
  const selectedPlan = plans.find((plan) => plan.planVersionId === selectedPlanVersionId);
  const statusChange = subscriptions.some((subscription) =>
    subscription.id === statusDraft?.id && subscription.lockVersion === statusDraft.lockVersion,
  ) ? statusDraft : null;

  const replacedSuccessorIds=new Set(subscriptions.map(item=>item.replacesCancelledSuccessorId).filter(Boolean));
  const successorByPredecessor = new Map(subscriptions.filter(item => item.predecessorSubscriptionId&&!replacedSuccessorIds.has(item.id))
    .map(item => [item.predecessorSubscriptionId, item]));
  function replacementFor(item:Subscription){
    const successor=successorByPredecessor.get(item.id);
    return successor?.status==="CANCELLED"&&successor.cancelledSuccessorReplaceable&&subscriptions.filter(s=>s.predecessorSubscriptionId===item.id).every(s=>s.cancelledSuccessorReplaceable)?successor:null;
  }
  function canPrepareRenewal(item:Subscription){
    return !!item.commercialProposalId&&!!item.endsAt&&(item.status==="ACTIVE"||item.status==="EXPIRED")&&
      (!successorByPredecessor.has(item.id)||!!replacementFor(item))&&eligibleCustomers.some(customer=>customer.id===item.customerAccountId);
  }
  function startRenewal(item:Subscription){
    if(!canPrepareRenewal(item)||busy||refreshRequired||statusChange||renewalId)return;
    setRenewalId(item.id);
    setReplacementSuccessorId(replacementFor(item)?.id??"");
    setSelectedCustomerId(item.customerAccountId);setSelectedPlanVersionId("");setUseApprovedProposal(true);
    setApprovedProposalId("");setCustomTerms(false);
    document.getElementById("pending-subscription")?.scrollIntoView({block:"start"});
  }
  const lifecycle = (item: Subscription) => {
    if (item.status === "PENDING") return "PENDING";
    if (item.status === "CANCELLED") return "CANCELLED";
    if (item.status === "SUSPENDED") return "SUSPENDED";
    if (item.status === "EXPIRED" || (asOf !== null && item.endsAt && Date.parse(item.endsAt) <= asOf)) return "ENDED";
    if (asOf !== null && Date.parse(item.startsAt) > asOf) return "SCHEDULED";
    if (asOf !== null && item.endsAt && Date.parse(item.endsAt) <= asOf + 90 * 86400000) return "DUE";
    return "ACTIVE";
  };
  const customerSubscriptions = subscriptions.filter(item => !customerFilter || item.customerAccountId === customerFilter);
  const visibleSubscriptions = customerSubscriptions.filter(item =>
    lifecycleFilter === "ALL" || (lifecycleFilter === "RENEWAL"
      ? !!item.commercialProposalId && !!item.endsAt && ["DUE", "ENDED"].includes(lifecycle(item)) &&
        (!successorByPredecessor.has(item.id)||!!replacementFor(item))
      : lifecycle(item) === lifecycleFilter));
  const lifecycleOptions = [
    ["ALL", "All subscriptions"], ["ACTIVE", "Active"], ["DUE", "Ends within 90 days"],
    ["ENDED", "Term ended / expired"], ["PENDING", "Pending"], ["SCHEDULED", "Scheduled"],
    ["SUSPENDED", "Suspended"], ["CANCELLED", "Cancelled"], ["RENEWAL", "Renewal not prepared"],
  ];

  async function load(){
    const r=await fetch("/api/platform/subscriptions/workspace",{cache:"no-store"});
    const p=await r.json().catch(()=>null);
    if(!r.ok) throw new Error(p?.error||"Subscriptions workspace could not be loaded.");
    setAsOf(Date.now());
    setPlans(p.data.plans); setSubscriptions(p.data.subscriptions); setOverrides(p.data.overrides); setActiveFeatures(p.data.activeFeatures);
  }

  useEffect(()=>{void Promise.resolve().then(()=>load()).catch(e=>setError(e instanceof Error?e.message:"Subscriptions workspace could not be loaded."));},[]);

  async function saveSubscription(change: {
    path: string; method: "POST" | "PATCH"; input: object;
    confirmation: string; expectedId?: string; scheduleId?: string; reviewCreated?: boolean; onSaved: () => void;
  }, permitted = canManage) {
    if (!permitted || busy || refreshRequired || savingSubscription.current) return;
    savingSubscription.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await submitWorkspaceChange(change.path, change.input, "Subscription could not be saved.", change.method);
      if (result.status === "rejected") {
        setError(result.message);
      } else if (result.status === "unconfirmed" || (change.expectedId && result.id !== change.expectedId)) {
        setRefreshRequired(true);
        setError("The save could not be confirmed. Refresh subscriptions and check the list before retrying.");
      } else {
        change.onSaved();
        setNotice({
          message: change.confirmation,
          scheduleId: change.scheduleId,
          createdSubscriptionId: change.reviewCreated ? result.id : undefined,
        });
        try {
          await load();
        } catch {
          setRefreshRequired(true);
          setError("Refresh subscriptions to see the saved change.");
        }
      }
    } finally {
      savingSubscription.current = false;
      setBusy(false);
    }
  }

  function createSubscription(form: HTMLFormElement) {
    const data = new FormData(form);
    const reason = data.get("reason")?.toString().trim();
    if (!reason) { setError("Enter a reason for creating the subscription."); return; }
    if (!selectedCustomer || !selectedPlan) return;
    if (useApprovedProposal && !approvedProposalId.trim()) return;
    if (renewalId && (!renewal?.endsAt || renewal.customerAccountId !== selectedCustomer.id || !useApprovedProposal)) return;
    const term = useApprovedProposal
      ? { startsAt: renewal?.endsAt ?? new Date().toISOString() }
      : manualSubscriptionWindow(String(data.get("contractStartDate") ?? ""), String(data.get("contractEndDate") ?? ""));
    if ("error" in term && term.error) {
      setContractDateError(term.error);
      return;
    }
    setContractDateError("");
    void saveSubscription({
      path: "/api/platform/subscriptions",
      method: "POST",
      input: {
        customerAccountId: selectedCustomer.id, planVersionId: selectedPlan.planVersionId,
        ...term, reason,
        ...(renewal && { predecessorSubscriptionId: renewal.id }),
        ...(replacementSuccessorId && {replacesCancelledSuccessorId:replacementSuccessorId}),
        ...(useApprovedProposal
          ? { commercialProposalId: approvedProposalId.trim() }
          : customTerms && contractedTerms(data)),
      },
      confirmation: `Pending subscription created for ${selectedCustomer.displayName}.`,
      reviewCreated: true,
      onSaved: () => {
        form.reset();
        setSelectedCustomerId(focusedCustomerId ?? "");
        setSelectedPlanVersionId("");
        setCustomTerms(false);
        setUseApprovedProposal(false);
        setApprovedProposalId("");
        setRenewalId("");setReplacementSuccessorId("");
      },
    });
  }

  function transition(subscription: Subscription, form: HTMLFormElement) {
    const reason = new FormData(form).get("reason")?.toString().trim();
    if (!reason) { setError("Enter a reason for changing the subscription status."); return; }
    if (!statusChange || statusChange.id !== subscription.id) return;
    void saveSubscription({
      path: `/api/platform/subscriptions/${encodeURIComponent(subscription.id)}`,
      method: "PATCH",
      input: { toStatus: statusChange.toStatus, expectedLockVersion: subscription.lockVersion, reason },
      expectedId: subscription.id,
      scheduleId: statusChange.toStatus === "ACTIVE" ? subscription.id : undefined,
      confirmation: `${subscription.customerName} subscription changed to ${statusChange.toStatus.toLowerCase()}.`,
      onSaved: () => setStatusDraft(null),
    });
  }

  async function refreshSubscriptions() {
    setBusy(true);
    try {
      await load();
      setRefreshRequired(false);
      setError(null);
    } catch {
      setError("Subscriptions could not be refreshed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function planActivated(versionId: string) {
    setSelectedPlanVersionId(current => current || versionId);
    await refreshSubscriptions();
  }

  async function createOverride(form: HTMLFormElement) {
    if (!canManageEntitlements) return;
    const data = new FormData(form);
    const from = new Date(String(data.get("effectiveFrom")));
    const end = String(data.get("effectiveTo") ?? "");
    const to = end ? new Date(end) : null;
    if (!Number.isFinite(from.getTime()) || (to && (!Number.isFinite(to.getTime()) || to <= from))) {
      setError("Enter a valid effective date range."); return;
    }
    await saveSubscription({
      path: "/api/platform/entitlements/overrides", method: "POST",
      input: { customerAccountId: data.get("customerId"), featureId: data.get("featureId"),
        decision: data.get("decision"), effectiveFrom: from.toISOString(), effectiveTo: to?.toISOString() ?? null,
        reason: String(data.get("reason") ?? "").trim() },
      confirmation: "Entitlement override created. Tenant RBAC was not changed.",
      onSaved: () => { form.reset(); setInspection(null); },
    }, canManageEntitlements);
  }

  async function revokeOverride(item: Override, form: HTMLFormElement) {
    if (!canManageEntitlements) return;
    await saveSubscription({
      path: "/api/platform/entitlements/overrides/" + encodeURIComponent(item.id) + "/revoke",
      method: "POST", input: { reason: String(new FormData(form).get("reason") ?? "").trim() },
      confirmation: "Entitlement override revoked with audit evidence preserved.",
      onSaved: () => { setRevokingOverrideId(""); setInspection(null); },
    }, canManageEntitlements);
  }

  return <div className={styles.grid}>
    {!focusedCustomerId && <>
      <div id="commercial-plan-catalog">
        <PlatformCatalogAdministrationPanel canManage={canManage} onPlanActivated={planActivated} />
      </div>
      <PlatformPricingAnalysisPanel canManage={canManage} />
      <TraceQmsQuotePanel onUseApprovedProposal={canManage ? (id) => {
        setUseApprovedProposal(true);
        setApprovedProposalId(id);
      } : undefined} />
    </>}
    <article className={styles.card}>
      <h3>Active plan versions</h3>
      <p>Pricing and allowances come from immutable activated plan versions. Existing subscriptions remain pinned to their contracted version.</p>
      <details className="workspace-disclosure"><summary>Compare available plan versions ({plans.length})</summary><div className="workspace-disclosure-content">
      {plans.length===0?<p>{asOf === null ? "Active plan versions are unavailable." : "No active plan version is available."}</p>:plans.map(plan=><div key={plan.planVersionId}>
        <strong>{plan.planName} · v{plan.version}</strong>
        <p>{plan.billingCadence??"Cadence not set"} · {money(plan.currency,plan.baseAmountCents)} · {plan.includedFullUsers??0} included full users</p>
      </div>)}
      </div></details>
      {canManage && plans.length === 0 && <>
        {asOf !== null && <p>Activate a plan version before creating a pending subscription.</p>}
        <button type="button" disabled={busy} onClick={() => void refreshSubscriptions()}>Refresh active plans</button>
      </>}
      {canManage && !focusedCustomerId && asOf !== null && plans.length === 0 &&
        <a href="#commercial-plan-catalog">Open plan catalog</a>}
      {notice?.createdSubscriptionId && <div className={styles.notice}>
        <p role="status">{notice.message}</p>
        <button type="button" disabled={busy || refreshRequired || !savedSubscription} onClick={reviewSavedSubscription}>
          Review saved subscription
        </button>
      </div>}
      {canManage && (
        <form id="pending-subscription" onSubmit={(event) => { event.preventDefault(); createSubscription(event.currentTarget); }}>
          <fieldset disabled={busy || refreshRequired || statusChange !== null || eligibleCustomers.length === 0 || plans.length === 0}
            style={{ display: "grid", gap: 12, border: 0, padding: 0 }}>
            {renewalId && <div>
              <strong>{replacementSuccessorId?"Prepare replacement for cancelled successor":"Prepare successor subscription"}</strong>
              {replacementSuccessorId&&<p>A new approved proposal is required. The cancelled successor and its history remain unchanged.</p>}
              <p>{renewal?.customerName} · Starts {renewal?.endsAt ? new Date(renewal.endsAt).toISOString() : "Unavailable"}</p>
              {renewal && <section aria-label="Existing contract summary">
                <p>Existing contract: {renewal.planName} · v{renewal.planVersion}</p>
                <p>{money(renewal.effectiveCurrency, renewal.effectiveBaseAmountCents)} · {renewal.effectiveBillingCadence ?? "Cadence not set"} · {renewal.effectiveIncludedFullUsers ?? "Not set"} included full users</p>
                <p>Contracted modules: {renewal.contractedModules?.length ? renewal.contractedModules.map(module => module.name + (module.status === "ACTIVE" ? "" : " (" + module.status.toLowerCase() + ")")).join(", ") : "None recorded"}</p>
                <p>Review the successor against its approved proposal. Existing contract terms are not automatically carried forward.</p>
              </section>}
              <button type="button" onClick={() => { setRenewalId(""); setReplacementSuccessorId(""); setApprovedProposalId(""); setUseApprovedProposal(false); setSelectedPlanVersionId(""); setCustomTerms(false); setSelectedCustomerId(focusedCustomerId ?? ""); }}>Cancel renewal</button>
            </div>}
            {!focusedCustomerId && <label>
              Customer account
              <select required disabled={!!renewalId} value={selectedCustomer?.id ?? ""} onChange={(event) => setSelectedCustomerId(event.target.value)}>
                <option value="">Select a customer</option>
                {eligibleCustomers.map((customer) => (
                  <option key={customer.id} value={customer.id}>
                    {customer.displayName} · {customer.accountCode} · {customer.status}
                  </option>
                ))}
              </select>
            </label>}
            <label>
              Active plan version
              <select ref={planSelector} required value={selectedPlan?.planVersionId ?? ""}
                onChange={(event) => setSelectedPlanVersionId(event.target.value)}>
                <option value="">Select a plan version</option>
                {plans.map((plan) => (
                  <option key={plan.planVersionId} value={plan.planVersionId}>
                    {plan.planName} · {plan.planCode} · v{plan.version}
                  </option>
                ))}
              </select>
            </label>
            {selectedPlan && <section className={styles.card} aria-label="Selected plan summary">
              <strong>{selectedPlan.planName} · v{selectedPlan.version}</strong>
              <p>{money(selectedPlan.currency, selectedPlan.baseAmountCents)} · {selectedPlan.billingCadence ?? "Cadence not set"}</p>
              <p>{selectedPlan.includedFullUsers ?? "Not set"} included full users · Additional user rate: {money(selectedPlan.currency, selectedPlan.additionalUserRateCents)}</p>
              <p>Storage allowance: {selectedPlan.storageAllowanceGb == null ? "Not set" : selectedPlan.storageAllowanceGb + " GB"}</p>
              <strong>Included modules</strong>
              {selectedPlan.includedModules === undefined ? <p>Module preview unavailable.</p> : selectedPlan.includedModules.length === 0 ? <p>No enabled modules configured.</p> : <ul>{selectedPlan.includedModules.map(module => <li key={module.key}>{module.name}{module.status !== "ACTIVE" ? " (" + module.status.toLowerCase() + ")" : ""}</li>)}</ul>}
              <p>Configured plan modules only. Effective customer access also depends on entitlement overrides and laboratory permissions.</p>
              {(customTerms || useApprovedProposal) && <p>Standard plan reference only. The approved proposal or customer-specific terms determine the contracted amounts.</p>}
            </section>}
            <label>
              <input type="checkbox" checked={useApprovedProposal} disabled={!!renewalId} onChange={(event) => {
                setUseApprovedProposal(event.target.checked);
                setContractDateError("");
              }} />
              Use an approved commercial proposal
            </label>
            {useApprovedProposal && <label>
              Approved proposal ID
              <input value={approvedProposalId} required onChange={(event) => setApprovedProposalId(event.target.value)} />
            </label>}
            {useApprovedProposal && <p>The proposal supplies the recurring price and a 12-month term. Select its customer and a plan with matching modules.</p>}
            {!useApprovedProposal && <details className="workspace-disclosure">
              <summary>Contract dates (optional)</summary>
              <div className="workspace-disclosure-content" onChange={() => setContractDateError("")}>
                <label>Contract start date (UTC) <input type="date" name="contractStartDate" min="0001-01-01" max="9999-12-31" /></label>
                <label>Contract end date (UTC) <input type="date" name="contractEndDate" min="0001-01-01" max="9999-12-31" /></label>
                <p>Dates take effect at midnight UTC. The end date is the first day outside the contract. Leave the start blank to use the current time, or the end blank for an open-ended term.</p>
                {contractDateError && <p role="alert">{contractDateError}</p>}
              </div>
            </details>}
            {!useApprovedProposal && <label>
              <input type="checkbox" checked={customTerms} disabled={!selectedPlan}
                onChange={(event) => setCustomTerms(event.target.checked)} />
              Use customer-specific contract terms
            </label>}
            {!useApprovedProposal && customTerms && selectedPlan && (
              <fieldset key={selectedPlan.planVersionId} style={{ display: "grid", gap: 12 }}>
                <legend>Contract terms</legend>
                <label>
                  Billing cadence
                  <select name="contractBillingCadence" defaultValue={selectedPlan.billingCadence ?? "MONTHLY"} required>
                    <option value="MONTHLY">Monthly</option>
                    <option value="ANNUAL">Annual</option>
                    <option value="CUSTOM">Custom</option>
                  </select>
                </label>
                <label>
                  Currency code
                  <input name="contractCurrency" defaultValue={selectedPlan.currency ?? "USD"}
                    pattern="[A-Za-z]{3}" maxLength={3} required />
                </label>
                <label>
                  Base amount (cents)
                  <input name="contractBaseAmountCents" type="number" min={0} max={2147483647} step={1}
                    defaultValue={selectedPlan.baseAmountCents ?? 0} required />
                </label>
                <label>
                  Included full users
                  <input name="contractIncludedFullUsers" type="number" min={0} max={2147483647} step={1}
                    defaultValue={selectedPlan.includedFullUsers ?? 0} required />
                </label>
                <label>
                  Additional user rate (cents)
                  <input name="contractAdditionalUserRateCents" type="number" min={0} max={2147483647} step={1}
                    defaultValue={selectedPlan.additionalUserRateCents ?? ""} />
                </label>
                <label>
                  Storage allowance (GB)
                  <input name="contractStorageAllowanceGb" type="number" min={0} max={2147483647} step={1}
                    defaultValue={selectedPlan.storageAllowanceGb ?? ""} />
                </label>
                <label>
                  Contract note
                  <textarea name="contractTermsNote" maxLength={1000} />
                </label>
              </fieldset>
            )}
            <label>
              Reason for creating the subscription
              <textarea name="reason" required maxLength={1000} />
            </label>
            <div>
              <button type="submit" disabled={!selectedCustomer || !selectedPlan}>
                {busy && !statusChange ? "Working…" : renewalId ? "Create pending successor" : "Create pending subscription"}
              </button>
            </div>
          </fieldset>
          {eligibleCustomers.length === 0 && <p>Link a laboratory to an onboarding or active customer before preparing a subscription.</p>}
        </form>
      )}
    </article>

    {focusedCustomerId && canManage && (onboardingCatalogOpened || (asOf !== null && plans.length === 0)) &&
      <details className="workspace-disclosure" onToggle={event => {
        if (event.currentTarget.open) setOnboardingCatalogOpened(true);
      }}>
        <summary>Set up a commercial plan</summary>
        {onboardingCatalogOpened && <div className="workspace-disclosure-content">
          <PlatformCatalogAdministrationPanel canManage={canManage} onPlanActivated={planActivated} />
          {plans.length > 0 && <button type="button" disabled={busy || refreshRequired || !selectedCustomer}
            onClick={() => planSelector.current?.focus()}>Continue subscription setup</button>}
        </div>}
      </details>}
    {focusedCustomerId && <article className={styles.card}>
      <h3>Customer billing</h3>
      <PlatformBillingContacts key={focusedCustomerId} customerAccountId={focusedCustomerId} initiallyOpen={showBillingContacts} />
      <details className="workspace-disclosure" ref={statementDisclosure} onToggle={event => {
        if (event.currentTarget.open) setStatementOpened(true);
      }}>
        <summary ref={statementSummary}>Account statements</summary>
        {statementOpened && <div className="workspace-disclosure-content">
          <ClientStatementPanel key={focusedCustomerId} customerAccountId={focusedCustomerId} ledgerRevision={ledgerRevision}
            onOpenInvoice={(id, _number, trigger) => openBillingInvoice(id, "statement", trigger)} />
          {onOpenBillingAudit && <button type="button" onClick={() => onOpenBillingAudit(focusedCustomerId, "statements")}>
            View statement download history
          </button>}
        </div>}
      </details>
      <details className="workspace-disclosure" ref={activityDisclosure} onToggle={event => {
        if (event.currentTarget.open) setActivityOpened(true);
      }}>
        <summary>Payments and credits</summary>
        {activityOpened && <div className="workspace-disclosure-content">
          {onOpenBillingAudit && <button type="button" onClick={() => onOpenBillingAudit(focusedCustomerId, "activity")}>
            View payment and credit export history
          </button>}
          <PlatformBillingActivity key={focusedCustomerId} customerAccountId={focusedCustomerId}
            onOpenInvoice={(id, trigger, refresh) => openBillingInvoice(id, "activity", trigger, refresh)} />
        </div>}
      </details>
      <PlatformReceivablesWorkspace canReviewSupport={canReviewSupport} key={`receivables:${focusedCustomerId}`} canManage={canManage} customers={customers} focusedCustomerId={focusedCustomerId}
        openedInvoice={openedInvoice} onCloseBillingInvoice={closeBillingInvoice} onOpenInvoice={(id, trigger, refresh) => openBillingInvoice(id, "collections", trigger, refresh)}
        ledgerRevision={ledgerRevision} onLedgerChanged={refreshLedgerViews} />
      {onOpenBillingAudit&&<div>
        <button type="button" onClick={()=>onOpenBillingAudit(focusedCustomerId,"reconciliation")}>View reconciliation download history</button>
        <button type="button" onClick={()=>onOpenBillingAudit(focusedCustomerId,"lifecycle")}>View lifecycle download history</button>
      </div>}
      <PlatformCommercialLifecycle key={focusedCustomerId} customerAccountId={focusedCustomerId} revision={String(asOf)+":"+ledgerRevision}
        onReview={(_customerId,contractId)=>{setLifecycleFilter("ALL");setSubscriptionToReview({id:contractId});}}
        onPrepare={canManage&&!busy&&!refreshRequired&&!statusChange&&!renewalId?(customerId,contractId,replacementId)=>{
          const item=subscriptions.find(s=>s.id===contractId&&s.customerAccountId===customerId);
          if(item&&canPrepareRenewal(item)&&(replacementFor(item)?.id??null)===replacementId)startRenewal(item);
          else {setLifecycleFilter("ALL");setSubscriptionToReview({id:contractId});}
        }:undefined} />
      <CustomerAccountingReconciliation key={focusedCustomerId} customerAccountId={focusedCustomerId} ledgerRevision={ledgerRevision} canManage={canManage && !busy && !refreshRequired}
        onOpenInvoice={(id, trigger, refresh) => openBillingInvoice(id, "accounting", trigger, refresh)} />
      <BillingSchedules id={billingSchedulesId} subscriptions={subscriptions.filter(item => item.customerAccountId === focusedCustomerId)}
        customers={customers} canManage={canManage && !busy && !refreshRequired} onOpenInvoice={openScheduleInvoice} />
    </article>}
    {!focusedCustomerId && <>
    <article className={styles.card}>
      <h3>Contracted recurring revenue</h3>
      <p>Current base subscription commitments only. Excludes taxes, one-time charges, usage, collections and pending contracts. Currency totals are separate.</p>
      {asOf !== null && <><CommercialRevenueSummary subscriptions={subscriptions} customers={customers} asOf={asOf} /></>}
    </article>

    <article className={styles.card}>
      <PlatformCommercialLifecycle revision={String(asOf)+":"+ledgerRevision}
        onReview={(customerId,contractId)=>{setCustomerFilter(customerId);setLifecycleFilter("ALL");setSubscriptionToReview({id:contractId});}}
        onPrepare={canManage&&!busy&&!refreshRequired&&!statusChange&&!renewalId?(customerId,contractId,replacementId)=>{
          const item=subscriptions.find(s=>s.id===contractId&&s.customerAccountId===customerId);
          if(item&&canPrepareRenewal(item)&&(replacementFor(item)?.id??null)===replacementId)startRenewal(item);
          else {setCustomerFilter(customerId);setLifecycleFilter("ALL");setSubscriptionToReview({id:contractId});}
        }:undefined} />
    </article>
    <article className={styles.card}>
      <h3>Customer commercial accounts</h3>
      <details className="workspace-disclosure" ref={billingReceivablesDisclosure}>
        <summary>Billing dashboard and accounts receivable</summary>
        <div className="workspace-disclosure-content">
          <PlatformReceivablesWorkspace canReviewSupport={canReviewSupport} canManage={canManage} customers={customers} openedInvoice={openedInvoice}
            onCloseBillingInvoice={closeBillingInvoice} onOpenInvoice={(id, trigger, refresh) => openBillingInvoice(id, "collections", trigger, refresh)} ledgerRevision={ledgerRevision} onLedgerChanged={refreshLedgerViews} />
        </div>
      </details>
      <details className="workspace-disclosure">
        <summary>QuickBooks Online accounting integration</summary>
        <div className="workspace-disclosure-content">
          <QuickBooksConnectionPanel canManage={canManage} customers={customers} ledgerRevision={ledgerRevision} onOpenInvoice={(id, trigger, refresh) => openBillingInvoice(id, "accounting", trigger, refresh)} />
        </div>
      </details>
      <BillingSchedules id={billingSchedulesId} subscriptions={subscriptions} customers={customers}
        canManage={canManage && !busy && !refreshRequired} onOpenInvoice={openScheduleInvoice} />
      <button type="button" disabled={asOf === null || busy || refreshRequired} onClick={() => downloadCommercialCsv("trace-qms-subscriptions.csv", [
        ["Customer code","Customer name","Subscription ID","Plan","Version","Status","Starts","Ends","Currency","Cadence","Base amount cents","Included users","Additional user rate cents","Storage GB","Proposal ID","Predecessor ID","Snapshot UTC"],
        ...subscriptions.map(item => [item.customerCode,item.customerName,item.id,item.planName,item.planVersion,item.status,item.startsAt,item.endsAt,item.effectiveCurrency,item.effectiveBillingCadence,item.effectiveBaseAmountCents,item.effectiveIncludedFullUsers,item.effectiveAdditionalUserRateCents,item.effectiveStorageAllowanceGb,item.commercialProposalId,item.predecessorSubscriptionId,asOf === null ? "" : new Date(asOf).toISOString()])
      ])}>Download subscription history CSV</button>
      <p>Review contracted terms and subscription history by customer. These summaries do not calculate invoices or grant tenant permissions.</p>
      {customers.length === 0 && <p>No customer accounts are configured.</p>}
      {customers.map(customer => {
        const history = subscriptions.filter(item => item.customerAccountId === customer.id);
        const current = history.filter(item => ["ACTIVE", "DUE"].includes(lifecycle(item)));
        const pending = history.filter(item => item.status === "PENDING");
        return <details key={customer.id}>
          <summary>{customer.displayName} · {customer.accountCode} · {customer.status} · {current.length} current / {pending.length} pending / {history.length} total</summary>
          <p>{customer.legalName} · {customer.organizationId ? "Laboratory linked" : "No laboratory linked"}</p>
          {current.length > 1 && <p role="status">Multiple current contracts: review each separately before interpreting commercial totals.</p>}
          {history.length === 0 && <p>No subscription history.</p>}
          {history.map(item => <div key={item.id}>
            <strong>{item.planName} v{item.planVersion} · {item.status}</strong>
            <p>{new Date(item.startsAt).toLocaleDateString()} – {item.endsAt ? new Date(item.endsAt).toLocaleDateString() : "Open-ended"}</p>
            <p>{money(item.effectiveCurrency, item.effectiveBaseAmountCents)} · {item.effectiveBillingCadence ?? "Cadence not set"} · {item.effectiveIncludedFullUsers ?? "Not set"} included users</p>
            <p>Additional user rate: {money(item.effectiveCurrency, item.effectiveAdditionalUserRateCents)} · Storage: {item.effectiveStorageAllowanceGb === null ? "Not set" : item.effectiveStorageAllowanceGb + " GB"}</p>
            <p>Contracted modules: {item.contractedModules?.length ? item.contractedModules.map(module => module.name + (module.status === "ACTIVE" ? "" : " (" + module.status.toLowerCase() + ")")).join(", ") : "None recorded"}</p>
            {item.commercialProposalId && <p>Approved proposal: {item.commercialProposalId}</p>}
            {item.predecessorSubscriptionId && <p>Predecessor: {item.predecessorSubscriptionId}</p>}
          </div>)}
          <h4>Separate entitlement overrides</h4>
          {overrides.filter(item => item.customerAccountId === customer.id).length === 0 && <p>No unrevoked overrides recorded.</p>}
          {overrides.filter(item => item.customerAccountId === customer.id).map(item => <p key={item.id}>
            {item.featureName} · {item.decision} · {new Date(item.effectiveFrom).toLocaleString()} – {item.effectiveTo ? new Date(item.effectiveTo).toLocaleString() : "Open-ended"}
            {asOf !== null && (Date.parse(item.effectiveFrom) > asOf ? " · Scheduled" : item.effectiveTo && Date.parse(item.effectiveTo) <= asOf ? " · Ended" : " · Within effective window")}
          </p>)}
          <p>Contracted modules and override windows are not a determination of effective access or individual user permissions.</p>
          <button type="button" onClick={() => {
            setCustomerFilter(customer.id);
            setLifecycleFilter("ALL");
            document.getElementById("customer-subscription-history")?.scrollIntoView({ block: "start" });
          }}>View customer subscription history</button>
        </details>;
      })}
    </article>

    </>}
    <article className={styles.card} id="customer-subscription-history">
      <h3>Customer subscriptions</h3>
      {notice?.scheduleId && <div className={styles.notice}>
        <p role="status">{notice.message}</p>
        <button type="button" disabled={busy || refreshRequired} onClick={() => {
          if (notice.scheduleId) openBillingSchedule(notice.scheduleId);
        }}>Open billing schedule</button>
      </div>}
      <p>Commercial subscription state is separate from tenant QMS roles and does not rewrite governed historical records.</p>
      <div style={{ display: "grid", gap: 12 }}>
        <p>Lifecycle summary: {customerSubscriptions.filter(item => lifecycle(item) === "ACTIVE").length} active · {customerSubscriptions.filter(item => lifecycle(item) === "DUE").length} ending within 90 days · {customerSubscriptions.filter(item => lifecycle(item) === "ENDED").length} ended · {customerSubscriptions.filter(item => lifecycle(item) === "PENDING").length} pending.</p>
        {!focusedCustomerId && <label>Filter customer<select value={customerFilter} onChange={event => setCustomerFilter(event.target.value)}>
          <option value="">All customers</option>
          {customers.map(customer => <option key={customer.id} value={customer.id}>{customer.displayName} · {customer.accountCode}</option>)}
        </select></label>}
        <label>Filter lifecycle<select value={lifecycleFilter} onChange={event => setLifecycleFilter(event.target.value)}>
          {lifecycleOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <p>{visibleSubscriptions.length} of {customerSubscriptions.length} subscriptions shown. Lifecycle indicators reflect the last workspace refresh and do not change stored status.</p>
        <button type="button" disabled={busy} onClick={() => void refreshSubscriptions()}>Refresh lifecycle summary</button>
      </div>
      <PlatformLicenseEditor customers={customers} canManage={canManage} focusedCustomerId={focusedCustomerId} />
      {visibleSubscriptions.length===0?<p>No subscriptions match the current filters.</p>:visibleSubscriptions.map(item=><div key={item.id}><PlatformCapacityEditor subscriptionId={item.id} canManage={canManage} onSaved={refreshSubscriptions}/>
        <strong id={`${subscriptionHistoryId}-${item.id}`} tabIndex={-1}>{item.customerName} · {item.planName} v{item.planVersion}</strong>
        <p>Stored status: {item.status} · {lifecycleOptions.find(([value]) => value === lifecycle(item))?.[1]}</p>
        <p>Contract starts <time dateTime={item.startsAt}>{contractBoundaryFormat.format(new Date(item.startsAt))} UTC</time></p>
        {(item.status === "ACTIVE" || item.status === "PENDING") && <button type="button"
          onClick={() => openBillingSchedule(item.id)}>View billing schedule</button>}
        {item.endsAt && <p>Contract ends <time dateTime={item.endsAt}>{contractBoundaryFormat.format(new Date(item.endsAt))} UTC</time></p>}
        {successorByPredecessor.has(item.id) && <p>Successor status: {successorByPredecessor.get(item.id)?.status}</p>}
        <p>Effective terms: {item.effectiveBillingCadence??"Cadence not set"} · {money(item.effectiveCurrency,item.effectiveBaseAmountCents)} · {item.effectiveIncludedFullUsers??0} included full users</p>
        <p>{item.contractBaseAmountCents!==null||item.contractBillingCadence!==null||item.contractCurrency!==null?"Customer-specific contracted / grandfathered terms":"Inherits immutable plan-version terms"}{item.contractTermsNote?" · "+item.contractTermsNote:""}</p>
        {item.commercialProposalId && <p>Approved proposal {item.commercialProposalId}</p>}
        {item.predecessorSubscriptionId && <p>Renews subscription {item.predecessorSubscriptionId}</p>}
        {item.replacesCancelledSuccessorId&&<p>Replaces cancelled successor {item.replacesCancelledSuccessorId}</p>}
        {successorByPredecessor.has(item.id)&&<p>{replacementFor(item)?"Cancelled pending successor is eligible for a newly approved replacement.":successorByPredecessor.get(item.id)?.status==="CANCELLED"?"Cancelled successor has history requiring manual review.":"Successor subscription already prepared."}</p>}
        {canManage&&canPrepareRenewal(item)&&<button type="button" disabled={busy||refreshRequired||!!statusChange||!!renewalId} onClick={()=>startRenewal(item)}>
          {replacementFor(item)?"Replace cancelled successor":"Renew subscription"}
        </button>}
        {canManage && (statusChange?.id === item.id ? (
          <form onSubmit={(event) => { event.preventDefault(); transition(item, event.currentTarget); }}>
            <fieldset disabled={busy} style={{ display: "grid", gap: 12, border: 0, padding: 0 }}>
              <label>
                Reason to change this subscription from {item.status.toLowerCase()} to {statusChange.toStatus.toLowerCase()}
                <textarea name="reason" required maxLength={1000} />
              </label>
              <div>
                <button type="submit" disabled={refreshRequired}>
                  {busy ? "Updating subscription…" : statusActions[statusChange.toStatus]}
                </button>{" "}
                <button type="button" onClick={() => setStatusDraft(null)}>Back</button>
              </div>
            </fieldset>
          </form>
        ) : nextStatuses(item.status).map((status) => (
          <button key={status} type="button" disabled={busy || refreshRequired || statusChange !== null || !!renewalId}
            onClick={() => {
              setError(null);
              setNotice(null);
              setStatusDraft({ id: item.id, lockVersion: item.lockVersion, toStatus: status });
            }}>
            {statusActions[status]}
          </button>
        )))}
      </div>)}
    </article>

    <>
    <article className={styles.card}>
      <h3>Effective module entitlement inspector</h3>
      <p>Read-only evaluation of current commercial entitlement rules. Individual laboratory permissions are not evaluated.</p>
      <label>Customer<select value={focusedCustomerId ?? inspectCustomerId} disabled={inspecting || !!focusedCustomerId} onChange={event => {
        setInspectCustomerId(event.target.value); setInspection(null); setInspectionError("");
      }}>
        <option value="">Select a linked customer</option>
        {customers.filter(customer => customer.organizationId && (!focusedCustomerId || customer.id === focusedCustomerId)).map(customer => <option key={customer.id} value={customer.id}>{customer.displayName} · {customer.accountCode}</option>)}
      </select></label>
      <button type="button" disabled={!(focusedCustomerId ?? inspectCustomerId) || inspecting || busy} onClick={() => void inspectEntitlements()}>{inspecting ? "Evaluating…" : "Inspect current entitlements"}</button>
      {inspectionError && <p role="alert">{inspectionError}</p>}
      {inspection && inspection.customerAccountId === (focusedCustomerId ?? inspectCustomerId) && <div>
        <p>Evaluated {new Date(inspection.evaluatedAt).toLocaleString()}. Re-run after commercial changes.</p>
        {inspection.modules.length === 0 && <p>No active catalog modules.</p>}
        <p>{inspection.modules.filter(module => module.entitled).length} entitled · {inspection.modules.filter(module => !module.entitled).length} not entitled</p>
        <label>Show modules<select value={entitlementFilter} onChange={event => setEntitlementFilter(event.target.value)}><option value="ALL">All modules</option><option value="ENTITLED">Entitled</option><option value="NOT_ENTITLED">Not entitled</option></select></label>
        {inspection.modules.filter(module => entitlementFilter === "ALL" || module.entitled === (entitlementFilter === "ENTITLED")).map(module => <div key={module.featureKey}>
          <strong>{module.name} · {module.entitled ? "Entitled" : "Not entitled"}</strong>
          <p>{module.source === "PLAN" ? "Active subscription plan" : module.source === "OVERRIDE_ENABLE" ? "Enable override" : module.source === "OVERRIDE_DISABLE" ? "Disable override" : "No qualifying commercial entitlement"}</p>
          {module.subscriptionId && <p>Subscription: {module.subscriptionId} · Plan version: {module.planVersionId}</p>}
        </div>)}
      </div>}
    </article>

    <article className={styles.card}>
      <h3>Active entitlement overrides</h3>
      <p>Overrides are effective-dated commercial feature decisions. They do not create tenant permissions.</p>
      {canManageEntitlements && <form onSubmit={event => { event.preventDefault(); void createOverride(event.currentTarget); }}>
        <fieldset disabled={busy || refreshRequired || !!revokingOverrideId} style={{ display: "grid", gap: 12 }}>
          <legend>Create entitlement override</legend>
          <label>Customer<select name="customerId" required defaultValue={focusedCustomerId ?? ""} key={focusedCustomerId ?? "all"}><option value="">Select customer</option>
            {customers.filter(c => c.status === "ACTIVE" && c.organizationId && (!focusedCustomerId || c.id === focusedCustomerId)).map(c => <option key={c.id} value={c.id}>{c.displayName} · {c.accountCode}</option>)}
          </select></label>
          <label>Module<select name="featureId" required defaultValue=""><option value="">Select module</option>
            {activeFeatures.map(f => <option key={f.id} value={f.id}>{f.name} · {f.key}</option>)}
          </select></label>
          <label>Decision<select name="decision" required defaultValue=""><option value="">Select decision</option><option value="ENABLE">Enable</option><option value="DISABLE">Disable</option></select></label>
          <label>Effective from (local time)<input name="effectiveFrom" type="datetime-local" required /></label>
          <label>Effective until (optional, local time)<input name="effectiveTo" type="datetime-local" /></label>
          <label>Reason for this entitlement override<textarea name="reason" required maxLength={1000} /></label>
          <button type="submit">Create entitlement override</button>
        </fieldset>
      </form>}
      {overrides.filter(item => !focusedCustomerId || item.customerAccountId === focusedCustomerId).length===0?<p>No active entitlement overrides.</p>:overrides.filter(item => !focusedCustomerId || item.customerAccountId === focusedCustomerId).map(item=><div key={item.id}>
        <strong>{item.customerName} · {item.featureName}</strong>
        <p>{item.decision} · effective {new Date(item.effectiveFrom).toLocaleDateString()}</p>
        {item.effectiveTo && <p>Ends {new Date(item.effectiveTo).toLocaleString()}</p>}
        <p>Reason: {item.reason}</p>
        {canManageEntitlements && (revokingOverrideId === item.id ?
          <form onSubmit={event => { event.preventDefault(); void revokeOverride(item, event.currentTarget); }}>
            <fieldset disabled={busy || refreshRequired}>
              <legend>Revoke {item.featureName} override</legend>
              <label>Reason for revoking this entitlement override<textarea name="reason" required maxLength={1000} /></label>
              <button type="submit">Confirm revocation</button>{" "}
              <button type="button" onClick={() => setRevokingOverrideId("")}>Back</button>
            </fieldset>
          </form> : <button type="button" disabled={busy || refreshRequired || !!revokingOverrideId} onClick={() => setRevokingOverrideId(item.id)}>Revoke override</button>)}
      </div>)}
    </article>

    </>
    {error?<div className={styles.error} role="alert">{error}</div>:null}
    {notice && !notice.scheduleId && !notice.createdSubscriptionId && <div className={styles.notice} role="status">{notice.message}</div>}
    {refreshRequired && <button type="button" disabled={busy} onClick={() => void refreshSubscriptions()}>
      Refresh subscriptions
    </button>}
  </div>;
}

function CommercialRevenueSummary({ subscriptions, customers, asOf }: {
  subscriptions: Subscription[]; customers: Customer[]; asOf: number;
}) {
  const activeCustomers = new Set(customers.filter(c => c.status === "ACTIVE" && c.organizationId).map(c => c.id));
  const current = subscriptions.filter(s => activeCustomers.has(s.customerAccountId) && s.status === "ACTIVE" &&
    Date.parse(s.startsAt) <= asOf && (!s.endsAt || Date.parse(s.endsAt) > asOf));
  const counts = new Map<string, number>();
  for (const item of current) counts.set(item.customerAccountId, (counts.get(item.customerAccountId) ?? 0) + 1);
  const totals = new Map<string, number>();
  let excluded = 0;
  const packages = new Map<string, number>();
  for (const item of current) {
    packages.set(item.planName, (packages.get(item.planName) ?? 0) + 1);
    if (counts.get(item.customerAccountId) !== 1 || !item.effectiveCurrency ||
      item.effectiveBaseAmountCents === null || !["MONTHLY", "ANNUAL"].includes(item.effectiveBillingCadence ?? "")) {
      excluded++; continue;
    }
    const annualCents = item.effectiveBaseAmountCents * (item.effectiveBillingCadence === "MONTHLY" ? 12 : 1);
    totals.set(item.effectiveCurrency, (totals.get(item.effectiveCurrency) ?? 0) + annualCents);
  }
  return <div>
    <p>As of {new Date(asOf).toLocaleString()} · {counts.size} customers with current contracts · {current.length} current subscriptions</p>
    {excluded > 0 && <p role="status">{excluded} current contracts excluded from revenue totals because of overlapping contracts or unsupported/missing pricing terms.</p>}
    {totals.size === 0 && <p>No eligible recurring base commitments to report.</p>}
    {Array.from(totals).map(([currency, annualCents]) => <div key={currency}>
      <strong>{currency}</strong>
      <p>Contracted MRR: {money(currency, annualCents / 12)} · Contracted ARR: {money(currency, annualCents)}</p>
    </div>)}
    <button type="button" onClick={() => downloadCommercialCsv("trace-qms-contracted-revenue.csv", [
      ["Snapshot UTC","Currency","Contracted MRR cents","Contracted ARR cents","Excluded contracts (all currencies)"],
      ...Array.from(totals).map(([currency,annual]) => [new Date(asOf).toISOString(),currency,Math.round(annual/12),annual,excluded])
    ])}>Download contracted revenue CSV</button>
    <h4>Current subscription distribution</h4>
    {Array.from(packages).map(([name, count]) => <p key={name}>{name}: {count}</p>)}
    <p>These are normalized contract values, not recognized revenue or confirmed payments.</p>
  </div>;
}

function BillingSchedules({ id, subscriptions, customers, canManage, onOpenInvoice }: {
  id: string;
  subscriptions: Subscription[];
  customers: Customer[];
  canManage: boolean;
  onOpenInvoice: (id: string, origin: HTMLButtonElement, refresh: () => void) => void;
}) {
  const scheduled = subscriptions.filter(item => item.status === "ACTIVE" || item.status === "PENDING");
  if (!scheduled.length) return null;
  const linkedCustomers = new Set(customers.filter(customer => customer.status === "ACTIVE" && customer.organizationId).map(customer => customer.id));
  return <details id={id}>
    <summary>Preview contract billing schedules</summary>
    <p>Scheduled dates are for planning. Open an invoice to see its issued amount and due date.</p>
    {scheduled.map(item => <BillingSchedulePreview key={item.id} id={`${id}-${item.id}`} item={item} onOpenInvoice={onOpenInvoice}
      canCreate={canManage && item.status === "ACTIVE" && linkedCustomers.has(item.customerAccountId)} />)}
  </details>;
}

function BillingSchedulePreview({ id, item, canCreate, onOpenInvoice }: {
  id: string;
  item: Subscription;
  canCreate: boolean;
  onOpenInvoice: (id: string, origin: HTMLButtonElement, refresh: () => void) => void;
}) {
  const [selected, setSelected] = useState("");
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedDraftId, setSavedDraftId] = useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = useState<{
    subscriptionId: string; periodStartsAt: string; reason: string;
    expectedPrice: { currency: string; baseAmountCents: number };
    replacesInvoiceId?: string;
  } | null>(null);
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<{
    lookupRevision: number;
    status: SubscriptionStatus;
  } & ({ schedule: InvoiceBillingSchedule; error?: never } | { error: string; schedule?: never })>();
  const [lookupRevision, setLookupRevision] = useState(0);
  const inFlight = useRef(false);
  const current = snapshot?.lookupRevision === lookupRevision && snapshot.status === item.status ? snapshot : null;
  const schedule = snapshot?.status === item.status ? snapshot.schedule : undefined;
  const scheduleError = current?.error;
  const checkingSchedule = !current;
  const periods = schedule?.periods ?? [];
  const draftablePeriods = periods.filter(period => period.baseAmountCents !== null && (!period.invoices.length || period.replacementFor));
  const selectedPeriod = draftablePeriods.find(period => period.startsAt === selected);
  const canSubmitDraft = Boolean(unconfirmed || (!checkingSchedule && !scheduleError && reason.trim() && selectedPeriod));

  function refreshSchedule() {
    setLookupRevision(version => version + 1);
  }

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    fetch(`/api/platform/subscriptions/${item.id}/billing-schedule`, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error("Billing schedule could not be loaded.");
        const { data } = await response.json() as { data: InvoiceBillingSchedule };
        if (!controller.signal.aborted) setSnapshot({ lookupRevision, status: item.status, schedule: data });
      }).catch(error => {
        if (!controller.signal.aborted) setSnapshot({ lookupRevision, status: item.status, error: error.message });
      });
    return () => controller.abort();
  }, [open, item.id, item.status, lookupRevision]);

  return <details id={id} onToggle={event => {
    if (event.currentTarget.open) refreshSchedule();
    setOpen(event.currentTarget.open);
  }}>
    <summary tabIndex={0}>{item.customerName} · {item.planName} · {item.status}</summary>
    {schedule?.reason && <p>{schedule.reason}</p>}
    {open && <button type="button" disabled={checkingSchedule || saving} onClick={refreshSchedule}>Refresh billing schedule</button>}
    {open && checkingSchedule && <p role="status">Checking billing schedule…</p>}
    {scheduleError && <p role="alert">{scheduleError}</p>}
    {canCreate && (schedule?.canDraft || unconfirmed) && <form onSubmit={async event => {
      event.preventDefault();
      if (!canCreate || inFlight.current || !canSubmitDraft) return;
      const submission = unconfirmed ?? (selectedPeriod?.baseAmountCents != null ? {
        subscriptionId: item.id, periodStartsAt: selected, reason: reason.trim(),
        expectedPrice: { currency: selectedPeriod.currency, baseAmountCents: selectedPeriod.baseAmountCents },
        ...(selectedPeriod.replacementFor ? { replacesInvoiceId: selectedPeriod.replacementFor.id } : {}),
      } : null);
      if (!submission) return;
      inFlight.current = true;
      setSaving(true);
      setMessage("");
      setSavedDraftId(null);
      try {
        const result = await submitWorkspaceChange("/api/platform/invoices", submission, "Draft invoice could not be created.");
        if (result.status === "rejected") {
          setMessage(result.message);
        } else if (result.status === "unconfirmed") {
          setUnconfirmed(submission);
          setMessage("Draft creation is unconfirmed. Retry the same submission or review the invoice register.");
        } else {
          setMessage(submission.replacesInvoiceId ? "Replacement draft saved." : "Draft invoice saved.");
          setSavedDraftId(result.id);
          refreshSchedule();
          setSelected("");
          setReason("");
          setUnconfirmed(null);
        }
      } finally { inFlight.current = false; setSaving(false); }
    }}>
      <fieldset disabled={saving}>
        <legend>Create draft invoice</legend>
        <label>Billing period <select required disabled={Boolean(unconfirmed || checkingSchedule || scheduleError)} value={selected} onChange={event => {setSelected(event.target.value);setReason("");setMessage("");setSavedDraftId(null);}}>
          <option value="">Select billing period</option>
          {draftablePeriods.map(period => <option key={period.startsAt} value={period.startsAt}>
            {period.startsAt.slice(0, 10)} – {period.endsAt.slice(0, 10)} · {money(period.currency, period.baseAmountCents)}
            {period.replacementFor && ` · Replace voided draft ${period.replacementFor.invoiceNumber}`}
          </option>)}
        </select></label>
        <label>Reason for creating draft invoice <textarea required maxLength={1000} readOnly={Boolean(unconfirmed)} value={reason} onChange={event => setReason(event.target.value)} /></label>
        <button type="submit" disabled={saving || !canSubmitDraft}>
          {saving ? "Saving draft…" : unconfirmed ? "Retry same submission"
            : selectedPeriod?.replacementFor ? "Create replacement draft" : "Create draft invoice"}
        </button>
        {unconfirmed && <button type="button" onClick={() => {
          setUnconfirmed(null);
          setSelected("");
          setReason("");
          setMessage("Review the billing period to verify the previous submission.");
          refreshSchedule();
        }}>Clear unconfirmed submission</button>}
      </fieldset>
    </form>}
    {message && <p role="status">{message}</p>}
    {savedDraftId && <button type="button" onClick={event => onOpenInvoice(savedDraftId, event.currentTarget, refreshSchedule)}>
      Open saved draft
    </button>}
    {periods.map(period => <p key={period.startsAt}>
      {period.startsAt.slice(0, 10)} to {period.endsAt.slice(0, 10)} (UTC)
      {(!period.invoices.length || period.replacementFor) && <>{" · "}{period.blockReason ?? money(period.currency, period.baseAmountCents)}</>}
      {period.invoices.map(invoice => <span key={invoice.id}>{" · "}
        <button type="button" onClick={event => onOpenInvoice(invoice.id, event.currentTarget, refreshSchedule)}>
          Invoice {invoice.invoiceNumber} · {invoice.status.toLowerCase()}
        </button>{" · "}{money(invoice.currency, invoice.baseAmountCents)}
      </span>)}
    </p>)}
  </details>;
}

type InvoiceRegisterRow = {id:string;invoiceNumber:string;customerName:string;customerCode:string;subscriptionId:string;periodStartsAt:string;periodEndsAt:string;currency:string;baseAmountCents:number;status:string;createdAt:string;issuedAt:string|null;dueAt:string|null;voidedAt:string|null;replacesInvoiceNumber:string|null;paidCents:number;creditCents:number;isOverdue:boolean;voidDisposition:InvoiceVoidDisposition};

type AgingSelection = ReceivablesInvoiceFilter & { customerName: string; fromBillingSummary?: true };
type BillingSummarySelection = { aging: AgingSelection } | { upcoming: UpcomingSelection };

type UpcomingSelection = {
  customerAccountId: string;
  customerName: string;
  currency: string;
  start: string;
  end: string;
};

type OpenedBillingInvoice = { id: string; visit: number; source: "schedule" | "statement" | "activity" | "accounting" | "collections" };

function PlatformReceivablesWorkspace({ canManage, canReviewSupport, customers, focusedCustomerId, openedInvoice, onCloseBillingInvoice, ledgerRevision, onLedgerChanged, onOpenInvoice }: {
  canManage: boolean;
  canReviewSupport: boolean;
  focusedCustomerId?: string;
  customers: Array<{ id: string; displayName: string; accountCode: string }>;
  openedInvoice: OpenedBillingInvoice | null;
  onCloseBillingInvoice: (restoreFocus: boolean) => void;
  onOpenInvoice: (id: string, trigger: HTMLButtonElement, refresh?: () => void) => void;
  ledgerRevision: number;
  onLedgerChanged: () => void;
}) {
  const [selection, setSelection] = useState<{
    visit: number;
    filter: BillingSummarySelection;
  } | null>(null);
  const origin = useRef<HTMLButtonElement | null>(null);
  function openRegister(filter: NonNullable<typeof selection>["filter"], button: HTMLButtonElement) {
    if (openedInvoice) onCloseBillingInvoice(false);
    origin.current = button;
    setSelection(prior => ({ filter, visit: (prior?.visit ?? 0) + 1 }));
  }
  function clearSelection() {
    setSelection(null);
    origin.current?.focus();
  }
  const current = openedInvoice ? undefined : selection?.filter;
  return <>
    <CustomerBillingDashboard customers={customers} focusedCustomerId={focusedCustomerId} ledgerRevision={ledgerRevision}
      onSelect={openRegister} />
    <AccountsReceivableAgingReport focusedCustomerId={focusedCustomerId} ledgerRevision={ledgerRevision}
      onSelect={(aging, button) => openRegister({ aging }, button)} />
    <PlatformInvoiceCollections key={focusedCustomerId??"all-customers"} canReviewSupport={canReviewSupport} canManage={canManage} focusedCustomerId={focusedCustomerId} ledgerRevision={ledgerRevision} onOpenInvoice={onOpenInvoice} />
    <CommercialInvoiceRegister
      canReviewSupport={canReviewSupport}
      key={openedInvoice ? `invoice:${openedInvoice.visit}` : selection?.visit ?? 0}
      canManage={canManage}
      focusedCustomerId={focusedCustomerId}
      aging={current && "aging" in current ? current.aging : undefined}
      upcoming={current && "upcoming" in current ? current.upcoming : undefined}
      invoiceId={openedInvoice?.id}
      backLabel={openedInvoice ? {
        schedule: "Back to billing schedule", statement: "Back to statement", activity: "Back to payments and credits", accounting: "Back to accounting reconciliation", collections: "Back to collection follow-up",
      }[openedInvoice.source] : undefined}
      onBackToInvoiceSource={() => {
        setSelection(null);
        onCloseBillingInvoice(true);
      }}
      onLedgerChanged={onLedgerChanged}
      onClearAging={clearSelection}
      onBackToSummary={clearSelection}
    />
  </>;
}

const emptyRegisterFilters = { search: "", status: "", issuedStart: "", issuedEnd: "", dueStart: "", dueEnd: "", sort: "" };
type RegisterFilters = typeof emptyRegisterFilters;
type InvoiceActivityDocument = { kind: "receipt" | "credit"; documentId: string };
type InvoiceRegisterNotice = {
  message: string;
  issuedInvoiceId?: string;
  activity?: InvoiceActivityDocument & { invoiceId: string; invoiceNumber: string };
};

export function CommercialInvoiceRegister({ canManage, canReviewSupport=false, focusedCustomerId, aging, upcoming, invoiceId, backLabel, onBackToInvoiceSource, onClearAging, onBackToSummary, onLedgerChanged }: {
  canManage: boolean;
  canReviewSupport?: boolean;
  focusedCustomerId?: string;
  aging?: AgingSelection;
  upcoming?: UpcomingSelection;
  onBackToSummary?: () => void;
  invoiceId?: string;
  backLabel?: string;
  onBackToInvoiceSource?: () => void;
  onClearAging?: () => void;
  onLedgerChanged?: () => void;
}) {
  const [action,setAction] = useState<{id:string;kind:"ISSUE"|"VOID"}|null>(null);
  const [reason,setReason] = useState("");
  const [due,setDue] = useState("");
  const [notice, setNotice] = useState<InvoiceRegisterNotice | null>(null);
  const [reviewInvoiceId, setReviewInvoiceId] = useState<string | null>(null);
  const openIssuedInvoiceButton = useRef<HTMLButtonElement>(null);
  const restoreIssuedInvoiceFocus = useRef(false);
  const [unconfirmed,setUnconfirmed] = useState<{
    invoiceId: string; action: "ISSUE" | "VOID"; expectedStatus: "DRAFT" | "ISSUED"; reason: string; dueAt?: string;
  } | null>(null);
  const initialFilters = useMemo(() => upcoming ? {
    ...emptyRegisterFilters, status: "OUTSTANDING", dueStart: upcoming.start, dueEnd: upcoming.end, sort: "DUE_ASC",
  } : emptyRegisterFilters, [upcoming]);
  const [filters, setFilters] = useState(initialFilters);
  const [applied, setApplied] = useState(filters);
  const [offset,setOffset] = useState(0);
  const [rows,setRows] = useState<InvoiceRegisterRow[]>([]);
  const [totals, setTotals] = useState<InvoiceRegisterTotals[]>([]);
  const [more,setMore] = useState(false);
  const [busy,setBusy] = useState(false);
  const [loaded,setLoaded] = useState(false);
  const [exporting, setExporting] = useState<"csv" | "totals-csv" | null>(null);
  const [dateError, setDateError] = useState("");
  const [exportError, setExportError] = useState("");
  const [error,setError] = useState("");
  const inFlight = useRef(false);
  const registerSummary = useRef<HTMLElement>(null);
  const registerQuery = useCallback((queryFilters: RegisterFilters) => {
    const query = new URLSearchParams({ search: queryFilters.search });
    const customerAccountId = focusedCustomerId ?? aging?.customerAccountId ?? upcoming?.customerAccountId;
    if (customerAccountId) query.set("customerAccountId", customerAccountId);
    if (invoiceId) query.set("invoiceId", invoiceId);
    if (queryFilters.status && !invoiceId && !aging) query.set("status", queryFilters.status);
    if (!invoiceId && !aging) {
      if (queryFilters.issuedStart) query.set("issuedStart", queryFilters.issuedStart);
      if (queryFilters.issuedEnd) query.set("issuedEnd", queryFilters.issuedEnd);
      if (queryFilters.dueStart) query.set("dueStart", queryFilters.dueStart);
      if (queryFilters.dueEnd) query.set("dueEnd", queryFilters.dueEnd);
      if (queryFilters.sort) query.set("sort", queryFilters.sort);
    }
    if (aging) {
      query.set("currency", aging.currency);
      query.set("agingBucket", aging.bucket);
    }
    if (upcoming) query.set("currency", upcoming.currency);
    return query;
  }, [aging, focusedCustomerId, invoiceId, upcoming]);

  const load = useCallback(async (queryFilters: RegisterFilters, nextOffset: number, preserveRows = false) => {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);setError("");setExportError("");setAction(null);setUnconfirmed(null);
    if (!preserveRows) {
      setRows([]);setTotals([]);setLoaded(false);setMore(false);
    }
    try {
      const query = registerQuery(queryFilters);
      if (!invoiceId) query.set("includeTotals", "1");
      async function fetchPage(pageOffset: number): Promise<{ data: InvoiceRegisterRow[]; hasMore?: boolean; totals?: InvoiceRegisterTotals[] }> {
        query.set("offset", String(pageOffset));
        const response = await fetch("/api/platform/invoices?" + query, { credentials: "same-origin", cache: "no-store" });
        if (!response.ok) throw new Error("Invoice register unavailable.");
        const body = await response.json();
        if (!Array.isArray(body.data)) throw new Error("Invoice register unavailable.");
        return body;
      }
      let resultOffset = nextOffset;
      let page = await fetchPage(resultOffset);
      if (preserveRows && page.data.length === 0 && resultOffset > 0) {
        resultOffset = Math.max(0, resultOffset - 50);
        page = await fetchPage(resultOffset);
      }
      setRows(page.data);
      setTotals(page.totals ?? []);
      setMore(page.hasMore === true);
      setApplied(queryFilters);
      setOffset(resultOffset);
      setLoaded(true);
      return true;
    } catch {
      setError(preserveRows ? "Invoice balances could not be refreshed. Refresh the register before recording another change."
        : "Invoice register unavailable. Refresh to retry.");
      return false;
    }
    finally {inFlight.current = false;setBusy(false);}
  }, [invoiceId, registerQuery]);

  useEffect(() => {
    if (!aging && !invoiceId && !upcoming) return;
    registerSummary.current?.focus();
    void Promise.resolve().then(() => load(initialFilters, 0));
  }, [aging, initialFilters, invoiceId, load, upcoming]);

  useEffect(() => {
    if (reviewInvoiceId || !restoreIssuedInvoiceFocus.current) return;
    restoreIssuedInvoiceFocus.current = false;
    openIssuedInvoiceButton.current?.focus();
  }, [reviewInvoiceId]);

  function closeIssuedInvoice() {
    restoreIssuedInvoiceFocus.current = true;
    setReviewInvoiceId(null);
    void load(applied, offset, true);
  }

  function onRecorded(row: InvoiceRegisterRow, message: string, activity: InvoiceActivityDocument) {
    setNotice({
      message: `Invoice ${row.invoiceNumber} · ${message}`,
      activity: { ...activity, invoiceId: row.id, invoiceNumber: row.invoiceNumber },
    });
    onLedgerChanged?.();
    return load(applied, offset, true);
  }

  async function exportRegister(format: "csv" | "totals-csv") {
    if (!loaded || busy || exporting || error) return;
    setExporting(format);
    setExportError("");
    try {
      const query = registerQuery(applied);
      query.set("format", format);
      const response = await fetch("/api/platform/invoices?" + query, { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error ?? "Invoice register export unavailable.");
      }
      if (!response.headers.get("content-type")?.startsWith("text/csv")) throw new Error("Invoice register export unavailable.");
      const filename = format === "totals-csv" ? "trace-qms-invoice-register-totals.csv" : "trace-qms-invoice-register.csv";
      downloadCommercialCsvFile(filename, await response.blob());
    } catch (problem) {
      setExportError(problem instanceof Error ? problem.message : "Invoice register export unavailable.");
    } finally {
      setExporting(null);
    }
  }

  const agingLabel = aging?.bucket === "OVERDUE" ? "Overdue balance"
    : aging && receivablesAgingColumns.find(([, , bucket]) => bucket === aging.bucket)?.[1];
  const savedActivity = notice?.activity;
  const savedActivityLabel = savedActivity
    ? `${savedActivity.kind === "receipt" ? "Payment receipt" : "Credit memo"} for invoice ${savedActivity.invoiceNumber}`
    : "";
  const issuedInvoiceId = notice?.issuedInvoiceId;
  const register = <details hidden={Boolean(reviewInvoiceId)} open={aging || invoiceId || upcoming ? true : undefined}>
    <summary ref={registerSummary} tabIndex={aging || invoiceId || upcoming ? -1 : undefined}>Invoice register</summary>
    {invoiceId ? onBackToInvoiceSource && <button type="button" onClick={onBackToInvoiceSource}>{backLabel}</button> : aging ? <div>
      <p><strong>{aging.customerName}</strong> · {aging.currency} · {agingLabel}</p>
      <p>Showing outstanding invoices at the time of retrieval.</p>
      <button type="button" onClick={onClearAging}>{aging.fromBillingSummary ? "Back to billing summary" : "Clear aging filter"}</button>
    </div> : upcoming ? <div>
      <p><strong>{upcoming.customerName}</strong> · {upcoming.currency}. Balances reflect the time of retrieval.</p>
      <button type="button" onClick={onBackToSummary}>Back to billing summary</button>
    </div> : <p>{focusedCustomerId ? "Search invoices for this customer." : "Search invoice numbers, customer names or customer codes."}</p>}
    <form onSubmit={event => {
      event.preventDefault();
      if (filters.issuedStart && filters.issuedEnd && filters.issuedStart > filters.issuedEnd) {
        setDateError("Enter an issue end date on or after the issue start date.");
        return;
      }
      if (filters.dueStart && filters.dueEnd && filters.dueStart > filters.dueEnd) {
        setDateError("Enter a due end date on or after the due start date.");
        return;
      }
      setDateError("");
      void load({ ...filters, search: filters.search.trim() }, 0);
    }}>
      {!invoiceId && <label>Search invoices <input value={filters.search} maxLength={120}
        onChange={event => setFilters({ ...filters, search: event.target.value })} /></label>}
      {!invoiceId && !aging && <label>Invoice status <select value={filters.status}
        onChange={event => setFilters({ ...filters, status: event.target.value })}>
        <option value="">All statuses</option>
        <option value="DRAFT">Draft</option>
        <option value="ISSUED">Issued</option>
        <option value="OUTSTANDING">Outstanding</option>
        <option value="VOIDED">Voided</option>
      </select></label>}
      {!invoiceId && !aging && <>
        {!upcoming && <button type="button" disabled={busy} onClick={() => {
          const { start, end } = upcomingInvoiceDates();
          const next = { ...filters, search: filters.search.trim(), status: "OUTSTANDING", issuedStart: "", issuedEnd: "", dueStart: start, dueEnd: end, sort: "DUE_ASC" };
          setFilters(next);
          setDateError("");
          void load(next, 0);
        }}>Invoices due in the next 30 days</button>}
        <details className="workspace-disclosure">
          <summary>Invoice issue dates{loaded && applied.issuedStart && ` · From ${applied.issuedStart}`}{loaded && applied.issuedEnd && ` · Through ${applied.issuedEnd}`}</summary>
          <div className="workspace-disclosure-content">
            <BillingDatePreset label="Issued date preset (UTC)" onSelect={range => {
              setFilters({ ...filters, issuedStart: range.start, issuedEnd: range.end });
              setDateError("");
            }} />
            <label>Issued from (UTC) <input type="date" max="9999-12-31" value={filters.issuedStart}
              onChange={event => { setFilters({ ...filters, issuedStart: event.target.value }); setDateError(""); }} /></label>
            <label>Issued through (UTC) <input type="date" max="9999-12-31" value={filters.issuedEnd}
              onChange={event => { setFilters({ ...filters, issuedEnd: event.target.value }); setDateError(""); }} /></label>
          </div>
        </details>
        <details className="workspace-disclosure">
          <summary>Payment due dates{loaded && applied.sort && " · Soonest due"}{loaded && applied.dueStart && ` · From ${applied.dueStart}`}{loaded && applied.dueEnd && ` · Through ${applied.dueEnd}`}</summary>
          <div className="workspace-disclosure-content">
            <BillingDatePreset label="Due date preset (UTC)" onSelect={range => {
              setFilters({ ...filters, dueStart: range.start, dueEnd: range.end });
              setDateError("");
            }} />
            <label>Due from (UTC) <input type="date" max="9999-12-31" value={filters.dueStart}
              onChange={event => { setFilters({ ...filters, dueStart: event.target.value }); setDateError(""); }} /></label>
            <label>Due through (UTC) <input type="date" max="9999-12-31" value={filters.dueEnd}
              onChange={event => { setFilters({ ...filters, dueEnd: event.target.value }); setDateError(""); }} /></label>
            <label>Sort invoices <select value={filters.sort} onChange={event => setFilters({ ...filters, sort: event.target.value })}>
              <option value="">Newest invoice number</option>
              <option value="DUE_ASC">Soonest due</option>
            </select></label>
          </div>
        </details>
        {dateError && <p role="alert">{dateError}</p>}
      </>}
      <button type="submit" disabled={busy}>{busy ? "Loading…" : invoiceId ? "Refresh invoice" : "Search / refresh invoices"}</button>
    </form>
    {loaded && <button type="button" disabled={busy || Boolean(exporting) || Boolean(error)} onClick={() => void exportRegister("csv")}>
      {exporting === "csv" ? "Exporting…" : "Export invoices CSV"}
    </button>}
    {error && <p role="alert">{error}</p>}
    {exportError && <p role="alert">{exportError}</p>}
    {notice && <p role="status">{notice.message}</p>}
    {savedActivity && <PlatformInvoiceDownloads key={`${savedActivity.kind}:${savedActivity.documentId}`}
      invoiceId={savedActivity.invoiceId} activity={savedActivity} label={savedActivityLabel} accessibleLabel={savedActivityLabel} />}
    {issuedInvoiceId && <button type="button" ref={openIssuedInvoiceButton} aria-disabled={busy} onClick={() => {
      if (!inFlight.current) setReviewInvoiceId(issuedInvoiceId);
    }}>Open issued invoice</button>}
    {loaded && <div>
      {!busy && !error && totals.length > 0 && <div className="table-wrap">
        <table>
          <caption>Totals for all matching invoices</caption>
          <thead><tr><th scope="col">Currency</th><th scope="col">Drafts</th><th scope="col">Issued</th>
            <th scope="col">Voided</th><th scope="col">Issued amount</th><th scope="col">Net payments</th>
            <th scope="col">Net credits</th><th scope="col">Outstanding balance</th></tr></thead>
          <tbody>{totals.map(total => <tr key={total.currency}>
            <th scope="row">{total.currency}</th>
            <td>{BigInt(total.draftCount).toLocaleString()}</td>
            <td>{BigInt(total.issuedCount).toLocaleString()}</td>
            <td>{BigInt(total.voidedCount).toLocaleString()}</td>
            <td>{formatReceivablesAmount(total.issuedCents)}</td>
            <td>{formatReceivablesAmount(total.paidCents)}</td>
            <td>{formatReceivablesAmount(total.creditCents)}</td>
            <td>{formatReceivablesAmount(total.outstandingCents)}</td>
          </tr>)}</tbody>
        </table>
        <button type="button" disabled={Boolean(exporting)} onClick={() => void exportRegister("totals-csv")}>
          {exporting === "totals-csv" ? "Exporting totals…" : "Export invoice totals CSV"}
        </button>
      </div>}
      {(!invoiceId || rows.length === 0) && <p role="status">{rows.length
        ? `Showing ${applied.status ? applied.status.toLowerCase() + " " : ""}invoices ${offset + 1}–${offset + rows.length}`
        : `No matching ${applied.status ? applied.status.toLowerCase() + " " : ""}invoices.`}</p>}
      {rows.map(row => {
        const voidBlocker = row.voidDisposition === "PAYMENT_OR_CREDIT_HISTORY" || row.voidDisposition === "ACCOUNTING_REVIEW"
          ? invoiceVoidBlockers[row.voidDisposition]
          : null;
        return <div key={row.id}>
        <strong>Invoice {row.invoiceNumber} · {row.status}</strong>
        <p>{row.customerName} ({row.customerCode}) · {money(row.currency,row.baseAmountCents)}</p>
        <p>Period: {row.periodStartsAt} – {row.periodEndsAt} · Created: {row.createdAt}</p>
        <p>Subscription: {row.subscriptionId}</p>
        {row.status === "ISSUED" && <p>Received: {money(row.currency,row.paidCents)} · Credits: {money(row.currency,row.creditCents)} · Remaining: {money(row.currency,row.baseAmountCents-row.paidCents-row.creditCents)} · {row.paidCents >= row.baseAmountCents ? "Paid in full" : row.paidCents + row.creditCents >= row.baseAmountCents ? "Settled with credits" : row.paidCents > 0 ? "Partially paid" : "Unpaid"}</p>}
        <InvoicePaymentPanel row={row} canManage={canManage && !busy && !error && action === null}
          onRecorded={(message, activity) => onRecorded(row, message, activity)} />
        <InvoiceCreditPanel row={row} canManage={canManage && !busy && !error && action === null}
          onRecorded={(message, activity) => onRecorded(row, message, activity)} />
        {row.issuedAt && <p>Issued: {row.issuedAt}</p>}
        {row.dueAt && <p>Payment due {row.dueAt.slice(0, 10)} UTC{row.isOverdue ? " · Overdue" : ""}</p>}
        {row.voidedAt && <p>Voided: {row.voidedAt}</p>}
        {row.replacesInvoiceNumber && <p>Replaces voided draft {row.replacesInvoiceNumber}.</p>}
        {row.issuedAt && <PlatformInvoiceDownloads invoiceId={row.id} label="Invoice downloads"
          accessibleLabel={`Downloads for invoice ${row.invoiceNumber}`} />}
        {canReviewSupport && invoiceId && row.issuedAt && <InvoiceScopedBillingSupport id={row.id} number={row.invoiceNumber}/>}
        {canManage && (row.status === "DRAFT" || row.status === "ISSUED") && (action?.id === row.id ?
          <form onSubmit={async event => {
            event.preventDefault();
            if (!canManage || inFlight.current || !reason.trim() || !action ||
                (row.status !== "DRAFT" && row.status !== "ISSUED") || (action.kind === "VOID" && Boolean(voidBlocker))) return;
            const choosingDueDate = !unconfirmed && action.kind === "ISSUE";
            const dueAt = choosingDueDate ? invoiceDueTimestamp(due) : null;
            if (choosingDueDate && !dueAt) {
              setNotice({ message: "Select today or a later payment due date (UTC)." });
              return;
            }
            const submission = unconfirmed ?? {
              invoiceId: row.id, action: action.kind, expectedStatus: row.status, reason: reason.trim(),
              ...(dueAt ? { dueAt } : {}),
            };
            inFlight.current = true;setBusy(true);setNotice(null);
            try {
              const result = await submitWorkspaceChange("/api/platform/invoices", submission, "Invoice transition rejected.", "PATCH");
              if (result.status === "rejected") {setNotice({ message: result.message });return;}
              if (result.status === "unconfirmed" || result.id !== submission.invoiceId) {
                setUnconfirmed(submission);
                setNotice({ message: "Invoice status is unconfirmed. Retry the same submission or refresh the register." });
                return;
              }
              setNotice({
                message: `Invoice ${row.invoiceNumber} ${action.kind === "ISSUE" ? "issued" : "voided"}.`,
                issuedInvoiceId: !invoiceId && action.kind === "ISSUE" ? result.id : undefined,
              });
              onLedgerChanged?.();
              setAction(null);setReason("");setDue("");setUnconfirmed(null);
            } finally {inFlight.current=false;setBusy(false);}
            await load(applied,offset,true);
          }}>
            <fieldset disabled={busy}>
              <legend>{action.kind === "ISSUE" ? "Issue invoice" : "Void invoice"} {row.invoiceNumber}</legend>
              {action.kind === "ISSUE" && <>
                <label>Payment due date (UTC)
                  <input type="date" min={invoiceDueDateAfter(0)} max="9999-12-31" required readOnly={Boolean(unconfirmed)}
                    value={due} onChange={event => setDue(event.target.value)} />
                </label>
                <div role="group" aria-label="Payment due date presets (UTC)">
                  {invoiceDueDatePresets.map(days => <button key={days} type="button" disabled={Boolean(unconfirmed)}
                    onClick={() => setDue(invoiceDueDateAfter(days))}>{days} days</button>)}
                </div>
                <p>Payment is due by the end of the selected UTC date.</p>
              </>}
              <label>Reason <textarea required maxLength={1000} readOnly={Boolean(unconfirmed)} value={reason} onChange={event=>setReason(event.target.value)} /></label>
              <p>{action.kind === "ISSUE" ? "Issuance records a financial obligation; no email or payment is processed." : "Voiding is permanent and preserves the invoice record."}</p>
              {action.kind === "VOID" && row.voidDisposition === "CANCEL_UNATTEMPTED_EXPORT" &&
                <p>Voiding also cancels queued accounting exports that have never been attempted.</p>}
              <button type="submit" disabled={!reason.trim() || (action.kind === "ISSUE" && !due) || (action.kind === "VOID" && Boolean(voidBlocker))}>{unconfirmed ? "Retry same submission" : action.kind === "ISSUE" ? "Confirm issuance" : "Confirm void"}</button>
              <button type="button" onClick={() => { setAction(null); setUnconfirmed(null); }}>Cancel</button>
            </fieldset>
          </form> : <div>
            {row.status === "DRAFT" && <button type="button" disabled={busy || action !== null || !!error} onClick={()=>{setAction({id:row.id,kind:"ISSUE"});setReason("");setDue("");setNotice(null);}}>Issue invoice</button>}
            {voidBlocker
              ? <p>{voidBlocker}</p>
              : <button type="button" disabled={busy || action !== null || !!error} onClick={() => {
                setAction({id:row.id,kind:"VOID"});setReason("");setDue("");setNotice(null);
              }}>Void invoice</button>}
          </div>)}
      </div>;
      })}
      {!invoiceId && <>
        <button type="button" disabled={busy || offset === 0} onClick={()=>void load(applied,Math.max(0,offset-50))}>Previous</button>
        <button type="button" disabled={busy || !more} onClick={()=>void load(applied,offset+50)}>Next</button>
      </>}
    </div>}
  </details>;
  return <>
    {register}
    {reviewInvoiceId && <CommercialInvoiceRegister canManage={canManage} canReviewSupport={canReviewSupport} invoiceId={reviewInvoiceId}
      focusedCustomerId={focusedCustomerId ?? aging?.customerAccountId ?? upcoming?.customerAccountId}
      backLabel="Back to invoice register" onBackToInvoiceSource={closeIssuedInvoice} onLedgerChanged={onLedgerChanged} />}
  </>;
}

function PlatformInvoiceDownloads({ invoiceId, activity, label, accessibleLabel }: {
  invoiceId: string;
  activity?: InvoiceActivityDocument;
  label: string;
  accessibleLabel: string;
}) {
  function href(format: "csv" | "print" | "pdf") {
    const params = new URLSearchParams(activity ? { kind: activity.kind, documentId: activity.documentId } : undefined);
    if (format !== "csv") params.set("format", format);
    return `/api/platform/invoices/${invoiceId}/document${params.size ? "?" + params : ""}`;
  }
  return <details>
    <summary aria-label={accessibleLabel}>{label}</summary>
    <p><a href={href("csv")}>CSV</a> · <a href={href("print")}>Print</a> · <a href={href("pdf")}>PDF</a></p>
  </details>;
}

function InvoicePaymentPanel({row,canManage,onRecorded}:{row:InvoiceRegisterRow;canManage:boolean;onRecorded: (message: string, activity: InvoiceActivityDocument) => Promise<boolean>}) {
  const [message,setMessage] = useState("");
  const [reverseId,setReverseId] = useState<string|null>(null);
  const [reverseReason,setReverseReason] = useState("");
  const [busy,setBusy] = useState(false);
  const [blocked,setBlocked] = useState(false);
  const inFlight = useRef(false);
  const endpoint = "/api/platform/invoices/payments";
  const history = useInvoiceLedgerHistory<{id:string;amountCents:number;receivedAt:string;method:string;reference:string;reversedAt:string|null;reversalReason:string|null;providerManaged:boolean}>(endpoint, row.id, inFlight);
  const working = busy || history.loading;

  return <details>
    <summary>Payment history and recording</summary>
    <InvoiceLedgerHistorySearch kind="payment" search={history.search} onSearch={history.setSearch}
      loading={history.loading} disabled={working} error={history.error} onSubmit={() => {
        if (inFlight.current) return;
        setReverseId(null);setReverseReason("");setMessage("");
        void history.reload();
      }} />
    {history.rows && <div>
      {history.appliedSearch && <p>References containing “{history.appliedSearch}”</p>}
      <p role="status">{history.rows.length === 0 ? "No matching payments." : `Payments loaded ${history.rows.length}`}</p>
      {history.rows.map(payment=><div key={payment.id}>
      <p>{payment.receivedAt} · {money(row.currency,payment.amountCents)} · {payment.method} · {payment.reference} · {payment.reversedAt ? "Reversed " + payment.reversedAt : "Recorded"}</p>
      <PlatformInvoiceDownloads invoiceId={row.id} activity={{ kind: "receipt", documentId: payment.id }}
        label="Receipt downloads" accessibleLabel={`Receipt downloads for payment ${payment.reference}`} />
      {payment.reversalReason && <p>Reversal reason {payment.reversalReason}</p>}
      {payment.providerManaged && <p>Linked to QuickBooks · accounting review required for corrections.</p>}
      {canManage && row.status==="ISSUED" && !payment.reversedAt && !payment.providerManaged && (reverseId===payment.id ?
        <form onSubmit={async event=>{
          event.preventDefault();
          if(inFlight.current || !canManage || blocked || !reverseReason.trim()) return;
          inFlight.current=true;setBusy(true);setMessage("");
          try {
            const result=await submitWorkspaceChange(endpoint,{paymentId:payment.id,reason:reverseReason.trim()},"Payment reversal rejected.","PATCH");
            if(result.status==="rejected"){setMessage(result.message);return;}
            if (result.status === "unconfirmed") {
              setMessage("Reversal unconfirmed. Check history or retry with the same reason.");
              return;
            }
            setBlocked(true);setReverseId(null);setReverseReason("");history.reset();
            setBlocked(!(await onRecorded("Payment reversal recorded.", { kind: "receipt", documentId: payment.id })));
          } finally {inFlight.current=false;setBusy(false);}
        }}>
          <fieldset disabled={working||blocked}>
            <legend>Reverse {money(row.currency,payment.amountCents)} payment</legend>
            <p>This permanently reverses the full recorded payment. It does not send a refund.</p>
            <label>Correction reason <textarea required maxLength={1000} value={reverseReason} onChange={event=>setReverseReason(event.target.value)}/></label>
            <button type="submit" disabled={!reverseReason.trim()}>Confirm reversal</button>
            <button type="button" onClick={()=>{setReverseId(null);setReverseReason("");}}>Cancel</button>
          </fieldset>
        </form> : <button type="button" disabled={working||blocked||reverseId!==null} onClick={()=>{setReverseId(payment.id);setReverseReason("");setMessage("");}}>Reverse payment</button>)}
      </div>)}{history.hasOlder &&
      <button type="button" disabled={working} onClick={() => void history.loadOlder()}>Load older payments</button>}</div>}
    {canManage && row.status==="ISSUED" && row.paidCents+row.creditCents<row.baseAmountCents && reverseId===null && <form onSubmit={async event=>{
      event.preventDefault();
      if(inFlight.current || blocked || !canManage) return;
      const form=event.currentTarget;
      const data=new FormData(form);
      const raw=String(data.get("amount")??"");
      const receivedAt=new Date(String(data.get("receivedAt")??""));
      const amountCents=Math.round(Number(raw)*100);
      if(!/^\d+(\.\d{1,2})?$/.test(raw)||!Number.isSafeInteger(amountCents)||amountCents<=0||amountCents>row.baseAmountCents-row.paidCents-row.creditCents||!Number.isFinite(receivedAt.getTime())||receivedAt.getTime()>Date.now()){setMessage("Enter a valid received payment within the remaining balance.");return;}
      inFlight.current=true;setBusy(true);setMessage("");
      try {
        const result=await submitWorkspaceChange(endpoint,{invoiceId:row.id,amountCents,receivedAt:receivedAt.toISOString(),method:data.get("method"),reference:data.get("reference"),reason:data.get("reason")},"Payment could not be recorded.");
        if(result.status==="rejected"){setMessage(result.message);return;}
        if (result.status === "unconfirmed") {
          setMessage("Payment unconfirmed. Check history or retry with the same details and reference.");
          return;
        }
        setBlocked(true);form.reset();history.reset();
        setBlocked(!(await onRecorded("Payment recorded.", { kind: "receipt", documentId: result.id })));
      } finally {inFlight.current=false;setBusy(false);}
    }}>
      <fieldset disabled={working||blocked}>
        <legend>Record external payment ({row.currency})</legend>
        <label>Amount <input name="amount" inputMode="decimal" required /></label>
        <label>Received at (local time) <input name="receivedAt" type="datetime-local" required /></label>
        <label>Method <select name="method">{["ACH","CHECK","WIRE","CARD","OTHER"].map(method=><option key={method}>{method}</option>)}</select></label>
        <label>External reference (no card or bank account numbers) <input name="reference" required maxLength={200}/></label>
        <label>Reason <textarea name="reason" required maxLength={1000}/></label>
        <button type="submit">Record received payment</button>
      </fieldset>
    </form>}
    {message && <p role="status">{message}</p>}
  </details>;
}

function InvoiceCreditPanel({row,canManage,onRecorded}:{row:InvoiceRegisterRow;canManage:boolean;onRecorded: (message: string, activity: InvoiceActivityDocument) => Promise<boolean>}) {
  const [message,setMessage]=useState("");
  const [reverseId,setReverseId]=useState<string|null>(null);
  const [reverseReason,setReverseReason]=useState("");
  const [busy,setBusy]=useState(false);
  const [blocked,setBlocked]=useState(false);
  const inFlight=useRef(false);
  const remaining=row.baseAmountCents-row.paidCents-row.creditCents;
  const endpoint = "/api/platform/invoices/credits";
  const history = useInvoiceLedgerHistory<{id:string;amountCents:number;reference:string;reason:string;createdAt:string;reversedAt:string|null;reversalReason:string|null;providerManaged:boolean}>(endpoint, row.id, inFlight);
  const working = busy || history.loading;

  return <details>
    <summary>Invoice credits</summary>
    <InvoiceLedgerHistorySearch kind="credit" search={history.search} onSearch={history.setSearch}
      loading={history.loading} disabled={working} error={history.error} onSubmit={() => {
        if (inFlight.current) return;
        setReverseId(null);setReverseReason("");setMessage("");
        void history.reload();
      }} />
    {history.rows && <div>
      {history.appliedSearch && <p>References containing “{history.appliedSearch}”</p>}
      <p role="status">{history.rows.length === 0 ? "No matching credits." : `Credits loaded ${history.rows.length}`}</p>
      {history.rows.map(credit=><div key={credit.id}>
      <p>{credit.createdAt} · {money(row.currency,credit.amountCents)} · {credit.reference} · {credit.reason}</p>
      <PlatformInvoiceDownloads invoiceId={row.id} activity={{ kind: "credit", documentId: credit.id }}
        label="Credit memo downloads" accessibleLabel={`Credit memo downloads for credit ${credit.reference}`} />
      {credit.providerManaged && <p>Linked to QuickBooks · accounting review required for corrections.</p>}
      {credit.reversedAt ? <p>Reversed {credit.reversedAt} · {credit.reversalReason}</p> : canManage && row.status==="ISSUED" && !credit.providerManaged && (reverseId===credit.id ?
        <form onSubmit={async event=>{
          event.preventDefault();
          if(inFlight.current||blocked||!canManage||!reverseReason.trim())return;
          inFlight.current=true;setBusy(true);setMessage("");
          try{
            const result=await submitWorkspaceChange(endpoint,{creditId:credit.id,reason:reverseReason.trim()},"Credit reversal rejected.","PATCH");
            if(result.status==="rejected"){setMessage(result.message);return;}
            if (result.status === "unconfirmed") {
              setMessage("Reversal unconfirmed. Check history or retry with the same reason.");
              return;
            }
            setBlocked(true);setReverseId(null);setReverseReason("");history.reset();
            setBlocked(!(await onRecorded("Credit reversal recorded.", { kind: "credit", documentId: credit.id })));
          }finally{inFlight.current=false;setBusy(false);}
        }}>
          <fieldset disabled={working||blocked}>
            <legend>Reverse {money(row.currency,credit.amountCents)} credit</legend>
            <p>This restores the full credited amount to the invoice balance and preserves the original credit.</p>
            <label>Correction reason <textarea required maxLength={1000} value={reverseReason} onChange={event=>setReverseReason(event.target.value)}/></label>
            <button type="submit" disabled={!reverseReason.trim()}>Confirm credit reversal</button>
            <button type="button" onClick={()=>{setReverseId(null);setReverseReason("");}}>Cancel</button>
          </fieldset>
        </form> : <button type="button" disabled={working||blocked||reverseId!==null} onClick={()=>{setReverseId(credit.id);setReverseReason("");setMessage("");}}>Reverse credit</button>)}
      </div>)}{history.hasOlder &&
      <button type="button" disabled={working} onClick={() => void history.loadOlder()}>Load older credits</button>}</div>}
    {canManage&&row.status==="ISSUED"&&remaining>0&&reverseId===null&&<form onSubmit={async event=>{
      event.preventDefault();
      if(inFlight.current||blocked||!canManage)return;
      const form=event.currentTarget;
      const data=new FormData(form);
      const raw=String(data.get("amount")??"");
      const amountCents=Math.round(Number(raw)*100);
      if(!/^\d+(\.\d{1,2})?$/.test(raw)||!Number.isSafeInteger(amountCents)||amountCents<=0||amountCents>remaining){setMessage("Enter a positive credit within the remaining balance.");return;}
      inFlight.current=true;setBusy(true);setMessage("");
      try{
        const result=await submitWorkspaceChange(endpoint,{invoiceId:row.id,amountCents,reference:data.get("reference"),reason:data.get("reason")},"Credit rejected.");
        if(result.status==="rejected"){setMessage(result.message);return;}
        if (result.status === "unconfirmed") {
          setMessage("Credit unconfirmed. Check history or retry with the same details and reference.");
          return;
        }
        setBlocked(true);form.reset();history.reset();
        setBlocked(!(await onRecorded("Credit recorded.", { kind: "credit", documentId: result.id })));
      }finally{inFlight.current=false;setBusy(false);}
    }}>
      <fieldset disabled={working||blocked}>
        <legend>Apply invoice credit ({row.currency})</legend>
        <p>Maximum credit: {money(row.currency,remaining)}. This reduces the amount owed without recording a payment or refund.</p>
        <label>Credit amount <input name="amount" inputMode="decimal" required/></label>
        <label>Credit reference <input name="reference" required maxLength={200}/></label>
        <label>Credit reason <textarea name="reason" required maxLength={1000}/></label>
        <button type="submit">Confirm invoice credit</button>
      </fieldset>
    </form>}
    {message&&<p role="status">{message}</p>}
  </details>;
}

type CustomerBillingTotal = {currency:string;invoiceCount:string;invoicedCents:string;paidCents:string;creditCents:string;outstandingCents:string;overdueCents:string;overdueCount:string;dueSoonCents:string};

function CustomerBillingDashboard({ customers, focusedCustomerId, ledgerRevision, onSelect }: {
  customers: Array<{ id: string; displayName: string; accountCode: string }>;
  focusedCustomerId?: string;
  ledgerRevision: number;
  onSelect: (selection: BillingSummarySelection, button: HTMLButtonElement) => void;
}) {
  const [selected,setSelected]=useState(focusedCustomerId ?? "");
  const { report: summary, busy, failed, refresh, reset } = usePlatformReceivablesReport<CustomerBillingTotal>(ledgerRevision);
  function formatTotal(currency:string,cents:string){
    const amount=BigInt(cents);
    const absolute=amount<BigInt(0)?-amount:amount;
    return currency+" "+(amount<BigInt(0)?"-":"")+(absolute/BigInt(100)).toLocaleString()+"."+(absolute%BigInt(100)).toString().padStart(2,"0");
  }
  return <section>
    <h4>Customer billing dashboard</h4>
    <p>Issued invoices only. Payments and credits are net of reversals. Totals are separated by currency and do not represent recognized revenue.</p>
    <form onSubmit={event => {
      event.preventDefault();
      if (selected && !busy) refresh("/api/platform/invoices/customer-summary?customerAccountId=" + encodeURIComponent(selected));
    }}>
      {!focusedCustomerId && <label>Customer <select value={selected} onChange={event => { setSelected(event.target.value); reset(); }}>
        <option value="">Select customer</option>
        {customers.map(customer=><option key={customer.id} value={customer.id}>{customer.displayName} · {customer.accountCode}</option>)}
      </select></label>}
      <button type="submit" disabled={busy||!selected}>{busy?"Loading…":"Refresh billing summary"}</button>
    </form>
    {failed && <p role="alert">Customer billing summary unavailable. Refresh to retry.</p>}
    {summary && <div>
      <p>Retrieved {new Date(summary.asOf).toLocaleString()}.</p>
      {busy && <p role="status">Refreshing billing summary…</p>}
      {summary.rows.length===0&&<p>No issued invoices for this customer.</p>}
      {summary.rows.map(total => {
        const account = {
          customerAccountId: selected,
          customerName: customers.find(customer => customer.id === selected)?.displayName ?? "Selected customer",
          currency: total.currency,
        };
        function balanceLink(cents: string, label: string, selection: BillingSummarySelection) {
          const amount = formatTotal(total.currency, cents);
          return BigInt(cents) > 0n ? <button type="button" disabled={busy} aria-label={`${label} for ${amount}`}
            onClick={event => onSelect(selection, event.currentTarget)}>{amount}</button> : amount;
        }
        return <div key={total.currency}>
          <h5>{total.currency}</h5>
          <dl>
            <dt>Issued invoices</dt><dd>{total.invoiceCount}</dd>
            <dt>Total invoiced</dt><dd>{formatTotal(total.currency,total.invoicedCents)}</dd>
            <dt>Net payments received</dt><dd>{formatTotal(total.currency,total.paidCents)}</dd>
            <dt>Net credits applied</dt><dd>{formatTotal(total.currency,total.creditCents)}</dd>
            <dt>Outstanding balance</dt>
            <dd>{balanceLink(total.outstandingCents, "View outstanding invoices", {
              aging: { ...account, bucket: "TOTAL", fromBillingSummary: true },
            })}</dd>
            <dt>Due in the next 30 days (UTC)</dt>
            <dd>{balanceLink(total.dueSoonCents, "View invoices due in the next 30 days", {
              upcoming: { ...account, ...upcomingInvoiceDates(new Date(summary.asOf)) },
            })}</dd>
            <dt>Overdue balance</dt>
            <dd>{balanceLink(total.overdueCents, "View overdue invoices", {
              aging: { ...account, bucket: "OVERDUE", fromBillingSummary: true },
            })}</dd>
            <dt>Overdue invoices</dt><dd>{total.overdueCount}</dd>
          </dl>
        </div>;
      })}
    </div>}
  </section>;
}

function AccountsReceivableAgingReport({ focusedCustomerId, ledgerRevision, onSelect }: {
  focusedCustomerId?: string;
  ledgerRevision: number;
  onSelect: (filter: AgingSelection, button: HTMLButtonElement) => void;
}) {
  const { report, busy, failed, refresh } = usePlatformReceivablesReport<ReceivablesAgingRow>(ledgerRevision);
  const [search,setSearch]=useState("");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const exportInFlight = useRef(false);
  async function exportCsv() {
    if (exportInFlight.current) return;
    exportInFlight.current = true;
    setExporting(true);
    setExportError("");
    try {
      const params = new URLSearchParams({ format: "csv", search: search.trim() });
      if (focusedCustomerId) params.set("customerAccountId", focusedCustomerId);
      const response = await fetch("/api/platform/invoices/aging?" + params, {
        credentials: "same-origin", cache: "no-store",
      });
      if (!response.ok) {
        const body = await response.json();
        setExportError(typeof body.error === "string" ? body.error : "Unable to download the aging report.");
        return;
      }
      if (!response.headers.get("content-type")?.startsWith("text/csv")) {
        throw new Error("Aging report CSV unavailable");
      }
      downloadCommercialCsvFile("trace-qms-receivables-aging.csv", await response.blob());
    } catch {
      setExportError("Unable to download the aging report.");
    } finally {
      exportInFlight.current = false;
      setExporting(false);
    }
  }
  const term=search.trim().toLowerCase();
  const visible=report?.rows.filter(row=>(row.customerName+" "+row.customerCode+" "+row.currency).toLowerCase().includes(term))??[];
  const currencies=Array.from(new Set(visible.map(row=>row.currency))).sort();
  return <section>
    <h4>Accounts receivable aging</h4>
    <p>Issued invoices with positive unpaid balances, net of payment and credit reversals. Aging uses UTC calendar dates; invoices due today are current. Currency totals are separate.</p>
    <button type="button" disabled={busy || exporting} onClick={() => {
      setExportError("");
      refresh("/api/platform/invoices/aging" + (focusedCustomerId ? "?customerAccountId=" + encodeURIComponent(focusedCustomerId) : ""));
    }}>{busy ? "Loading…" : "Refresh aging report"}</button>
    {failed && <p role="alert">Accounts receivable report unavailable. Refresh to retry.</p>}
    {report&&<div>
      <p>Retrieved {new Date(report.asOf).toLocaleString()}. Downloads use balances at the time of export.</p>
      {busy && <p role="status">Refreshing aging balances…</p>}
      <label>{focusedCustomerId ? "Filter currency" : "Filter customer or currency"}
        <input value={search} maxLength={120} onChange={event => setSearch(event.target.value)} />
      </label>
      <button type="button" disabled={busy || exporting || visible.length === 0} onClick={() => void exportCsv()}>
        {exporting ? "Exporting…" : "Export aging CSV"}
      </button>
      {exportError && <p role="alert">{exportError}</p>}
      {visible.length===0&&<p>No matching outstanding receivables.</p>}
      {currencies.map(currency=>{
        const rows=visible.filter(row=>row.currency===currency);
        return <div key={currency} style={{overflowX:"auto"}}>
          <h5>{currency}</h5>
          <table>
            <caption>Outstanding balances — {currency}</caption>
            <thead><tr><th scope="col">Customer</th><th scope="col">Open invoices</th>{receivablesAgingColumns.map(([key,label])=><th scope="col" key={key}>{label}</th>)}</tr></thead>
            <tbody>{rows.map((row) => <tr key={row.customerAccountId}>
              <th scope="row">{row.customerName} · {row.customerCode}</th>
              <td>{row.invoiceCount}</td>
              {receivablesAgingColumns.map(([key, label, bucket]) => {
                const amount = formatReceivablesAmount(row[key]);
                return <td key={key}>{BigInt(row[key]) > 0n ? (
                  <button type="button" className={styles.receivablesBalance} disabled={busy}
                    aria-label={`View invoices for ${row.customerName}, ${row.currency}, ${label}, ${amount}`}
                    onClick={(event) => onSelect({
                      customerName: row.customerName, customerAccountId: row.customerAccountId,
                      currency: row.currency, bucket,
                    }, event.currentTarget)}
                  >{amount}</button>
                ) : amount}</td>;
              })}
            </tr>)}</tbody>
            <tfoot><tr><th scope="row">Displayed total</th><td>{rows.reduce((sum,row)=>sum+BigInt(row.invoiceCount),BigInt(0)).toString()}</td>{receivablesAgingColumns.map(([key])=><td key={key}>{formatReceivablesAmount(rows.reduce((sum,row)=>sum+BigInt(row[key]),BigInt(0)).toString())}</td>)}</tr></tfoot>
          </table>
        </div>;
      })}
    </div>}
  </section>;
}

type QuickBooksConnection={id:string;environment:string;realmId:string;status:string;accessExpiresAt:string|null;refreshExpiresAt:string|null};
function QuickBooksConnectionPanel({canManage,customers,onOpenInvoice,ledgerRevision}:{canManage:boolean;customers:QuickBooksLocalCustomer[];ledgerRevision:number;onOpenInvoice:(id:string,trigger:HTMLButtonElement,refresh:()=>void)=>void}){
 const [rows,setRows]=useState<QuickBooksConnection[]|null>(null);
 const [enabled,setEnabled]=useState(false);
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState("");
 const [selected,setSelected]=useState("");
 const [reason,setReason]=useState("");
 const inFlight=useRef(false);
 async function load(){
  setRows(null);setEnabled(false);setSelected("");setReason("");
  const response=await fetch("/api/platform/accounting/quickbooks/connections",{credentials:"same-origin",cache:"no-store"});
  const body=await response.json();
  if(!response.ok||!Array.isArray(body.data))throw new Error("Unavailable");
  setRows(body.data);setEnabled(body.authorizationEnabled===true);
 }
 async function run(action:"load"|"authorize"|"disconnect"){
  if(inFlight.current)return;
  inFlight.current=true;setBusy(true);setNotice("");
  try{
   if(action==="load")await load();
   if(action==="authorize"&&canManage&&enabled){
    const response=await fetch("/api/platform/accounting/quickbooks/authorize",{method:"POST",credentials:"same-origin"});
    const body=await response.json();
    if(!response.ok||typeof body.authorizationUrl!=="string")throw new Error("Unavailable");
    const url=new URL(body.authorizationUrl);
    if(url.origin!=="https://appcenter.intuit.com"||url.pathname!=="/connect/oauth2")throw new Error("Invalid authorization destination");
    window.location.assign(url.toString());
   }
   if(action==="disconnect"&&canManage&&selected&&reason.trim()){
    const result=await submitWorkspaceChange("/api/platform/accounting/quickbooks/connections",{connectionId:selected,action:"DISCONNECT",reason:reason.trim()},"Disconnection not confirmed.","PATCH");
    setNotice(result.status==="saved"?"Disconnection recorded.": "Disconnection not confirmed. Review connection status before retrying.");
    await load();
   }
  }catch{setNotice("QuickBooks operation not confirmed. Refresh connection status before retrying.");}
  finally{inFlight.current=false;setBusy(false);}
 }
 return <section>
  <h4>QuickBooks Online connections</h4>
  <p>Sandbox authorization only. Stored credential status does not establish live connectivity. No automatic accounting synchronization is enabled.</p>
  <button type="button" disabled={busy} onClick={()=>void run("load")}>Refresh connections</button>
  {notice&&<p role="status">{notice}</p>}
  {rows&&<div>
   <p>{enabled?"Sandbox authorization enabled.":"Sandbox authorization disabled."}</p>
   {canManage&&<button type="button" disabled={busy||!enabled} onClick={()=>void run("authorize")}>Connect or reconnect QuickBooks sandbox</button>}
   {rows.length===0&&<p>No registered companies.</p>}
   {rows.map(row=><div key={row.id}>
    <p><strong>{row.environment} · Company {row.realmId}</strong> — {row.status.replaceAll("_"," ")}</p>
    <p>Access expiry: {row.accessExpiresAt?new Date(row.accessExpiresAt).toLocaleString():"—"}; refresh expiry: {row.refreshExpiresAt?new Date(row.refreshExpiresAt).toLocaleString():"—"}</p>
    {canManage&&row.environment==="SANDBOX"&&row.status!=="DISCONNECTED"&&<button type="button" disabled={busy} onClick={()=>{setSelected(row.id);setReason("");}}>Disconnect company</button>}
    {row.environment==="SANDBOX"&&<details className="workspace-disclosure"><summary>Customer and service mappings</summary><div className="workspace-disclosure-content">
{row.environment==="SANDBOX"&&<QuickBooksCustomerMappingPanel connectionId={row.id} customers={customers} canManage={canManage&&enabled&&!busy&&selected===""&&row.status!=="DISCONNECTED"&&row.status!=="REAUTHORIZATION_REQUIRED"} />}
{row.environment==="SANDBOX"&&<QuickBooksItemPanel connectionId={row.id} canManage={canManage&&enabled&&!busy&&selected===""&&row.status!=="DISCONNECTED"&&row.status!=="REAUTHORIZATION_REQUIRED"} />}
{row.environment==="SANDBOX"&&<QuickBooksCustomerExportPanel connectionId={row.id} customers={customers} canManage={canManage&&enabled&&!busy&&selected===""&&row.status!=="DISCONNECTED"&&row.status!=="REAUTHORIZATION_REQUIRED"} />}
    </div></details>}
    {row.environment==="SANDBOX"&&<details className="workspace-disclosure"><summary>Invoice and tax configuration</summary><div className="workspace-disclosure-content">
{row.environment==="SANDBOX"&&<QuickBooksInvoiceReadinessPanel key={row.id} connectionId={row.id} canManage={canManage&&enabled&&!busy&&selected===""&&row.status!=="DISCONNECTED"&&row.status!=="REAUTHORIZATION_REQUIRED"} />}
{row.environment==="SANDBOX"&&<QuickBooksTaxPanel key={row.id} connectionId={row.id} canManage={canManage&&enabled&&!busy&&selected===""&&row.status!=="DISCONNECTED"&&row.status!=="REAUTHORIZATION_REQUIRED"} />}
    </div></details>}
    {row.environment==="SANDBOX"&&<details className="workspace-disclosure"><summary>Invoice, payment and credit synchronization</summary><div className="workspace-disclosure-content">
{row.environment==="SANDBOX"&&<QuickBooksInvoiceExportRegister key={row.id} connectionId={row.id} canManage={canManage&&enabled&&!busy&&selected===""&&row.status!=="DISCONNECTED"&&row.status!=="REAUTHORIZATION_REQUIRED"} />}
{row.environment==="SANDBOX"&&<QuickBooksPaymentPanel key={row.id} connectionId={row.id} canWithdraw={canManage&&enabled&&!busy&&selected===""} canManage={canManage&&enabled&&!busy&&selected===""&&row.status!=="DISCONNECTED"&&row.status!=="REAUTHORIZATION_REQUIRED"} />}
{row.environment==="SANDBOX"&&<QuickBooksCreditPanel key={row.id} connectionId={row.id} onOpenInvoice={onOpenInvoice} canReview={canManage&&enabled&&!busy&&selected===""} canManage={canManage&&enabled&&!busy&&selected===""&&row.status!=="DISCONNECTED"&&row.status!=="REAUTHORIZATION_REQUIRED"} />}
    </div></details>}
    {row.environment==="SANDBOX"&&<AccountingWorkspace connectionId={row.id} customers={customers} canManage={canManage&&!busy} onOpenInvoice={onOpenInvoice} ledgerRevision={ledgerRevision}/>}
    {row.environment==="SANDBOX"&&<details className="workspace-disclosure"><summary>Operations and recovery</summary><div className="workspace-disclosure-content">
{row.environment==="SANDBOX"&&<QuickBooksOperationsPanel key={row.id} connectionId={row.id} canWithdrawIntent={canManage&&enabled&&!busy} canManage={canManage&&enabled&&!busy&&selected===""&&row.status!=="DISCONNECTED"&&row.status!=="REAUTHORIZATION_REQUIRED"} />}
    </div></details>}
    {selected===row.id&&<form onSubmit={event=>{event.preventDefault();void run("disconnect");}}>
     <p>Revoke authorization for this company. Historical mappings remain.</p>
     <label>Disconnection reason <textarea required maxLength={1000} value={reason} disabled={busy} onChange={event=>setReason(event.target.value)}/></label>
     <button type="submit" disabled={busy||!reason.trim()}>Confirm disconnection</button>
     <button type="button" disabled={busy} onClick={()=>{setSelected("");setReason("");}}>Cancel</button>
    </form>}
   </div>)}
  </div>}
 </section>;
}

type QuickBooksLocalCustomer={id:string;displayName:string;accountCode:string};
type QuickBooksExternalCustomer={id:string;displayName:string};
type QuickBooksCustomerMapping={customerAccountId:string;externalCustomerId:string;createdAt:string};
function QuickBooksCustomerMappingPanel({connectionId,customers,canManage}:{connectionId:string;customers:QuickBooksLocalCustomer[];canManage:boolean}){
 const [local,setLocal]=useState("");
 const [term,setTerm]=useState("");
 const [results,setResults]=useState<QuickBooksExternalCustomer[]>([]);
 const [chosen,setChosen]=useState("");
 const [reason,setReason]=useState("");
 const [mappings,setMappings]=useState<QuickBooksCustomerMapping[]|null>(null);
 const [truncated,setTruncated]=useState(false);
 const [searchTruncated,setSearchTruncated]=useState(false);
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState("");
 const inFlight=useRef(false);
 const endpoint="/api/platform/accounting/quickbooks/customers";
 const match=results.find(item=>item.id===chosen);
 const localCustomer=customers.find(item=>item.id===local);
 function clearSelection(){setResults([]);setChosen("");setReason("");setSearchTruncated(false);}
 async function loadMappings(){
  setMappings(null);
  const response=await fetch(endpoint+"?"+new URLSearchParams({connectionId}),{credentials:"same-origin",cache:"no-store"});
  const body=await response.json();
  if(!response.ok||!Array.isArray(body.data))throw new Error("Unavailable");
  setMappings(body.data);setTruncated(body.truncated===true);
 }
 async function run(action:"history"|"search"|"map"){
  if(inFlight.current)return;
  inFlight.current=true;setBusy(true);setNotice("");
  try{
   if(action==="history"){clearSelection();await loadMappings();}
   if(action==="search"&&canManage&&localCustomer&&term.trim().length>=2){
    clearSelection();
    const response=await fetch(endpoint+"?"+new URLSearchParams({connectionId,search:term.trim()}),{credentials:"same-origin",cache:"no-store"});
    const body=await response.json();
    if(!response.ok||!Array.isArray(body.data))throw new Error("Unavailable");
    setResults(body.data);setSearchTruncated(body.truncated===true);
    if(body.data.length===0)setNotice("No matching active QuickBooks customers.");
   }
   if(action==="map"&&canManage&&localCustomer&&match&&reason.trim()){
    const result=await submitWorkspaceChange(endpoint,{connectionId,customerAccountId:local,externalCustomerId:match.id,expectedDisplayName:match.displayName,reason:reason.trim()},"Mapping not confirmed.");
    clearSelection();setLocal("");
    setNotice(result.status==="saved"?"Customer mapping saved.":"Mapping not confirmed. Review the register before retrying.");
    await loadMappings();
   }
  }catch{clearSelection();setNotice("QuickBooks customer operation unavailable or unconfirmed. Refresh the mapping register before retrying.");}
  finally{inFlight.current=false;setBusy(false);}
 }
 return <details>
  <summary>Customer mappings</summary>
  <button type="button" disabled={busy} onClick={()=>void run("history")}>Refresh mapping register</button>
  {notice&&<p role="status">{notice}</p>}
  {mappings&&<div>
   {truncated&&<p>Showing the first 500 mappings.</p>}
   {mappings.length===0&&<p>No saved mappings.</p>}
   {mappings.map(item=><p key={item.customerAccountId}>{customers.find(c=>c.id===item.customerAccountId)?.displayName??item.customerAccountId} — QuickBooks customer {item.externalCustomerId}</p>)}
  </div>}
  {canManage&&<div>
   <label>Trace QMS customer <select disabled={busy} value={local} onChange={event=>{setLocal(event.target.value);setTerm("");clearSelection();}}>
    <option value="">Select customer</option>
    {customers.map(c=><option key={c.id} value={c.id}>{c.displayName} · {c.accountCode}</option>)}
   </select></label>
   <form onSubmit={event=>{event.preventDefault();void run("search");}}>
    <label>QuickBooks customer name <input disabled={busy||!local} value={term} maxLength={100} onChange={event=>{setTerm(event.target.value);clearSelection();}}/></label>
    <button type="submit" disabled={busy||!local||term.trim().length<2}>Search QuickBooks customers</button>
   </form>
   {searchTruncated&&<p>More matches exist. Refine the search.</p>}
   {results.length>0&&<label>Matching QuickBooks customer <select disabled={busy} value={chosen} onChange={event=>{setChosen(event.target.value);setReason("");}}>
    <option value="">Select match</option>
    {results.map(c=><option key={c.id} value={c.id}>{c.displayName} · {c.id}</option>)}
   </select></label>}
   {match&&localCustomer&&<form onSubmit={event=>{event.preventDefault();void run("map");}}>
    <p>Confirm association: {localCustomer.displayName} ({localCustomer.accountCode}) → {match.displayName} ({match.id}). This does not create or edit a QuickBooks customer.</p>
    <label>Mapping reason <textarea required maxLength={1000} disabled={busy} value={reason} onChange={event=>setReason(event.target.value)}/></label>
    <button type="submit" disabled={busy||!reason.trim()}>Confirm customer mapping</button>
    <button type="button" disabled={busy} onClick={clearSelection}>Cancel mapping</button>
   </form>}
  </div>}
 </details>;
}

type CustomerExportJob={id:string;sourceKey:string;requestId:string;status:string;attemptCount:number;lastErrorCode:string|null;updatedAt:string};
function QuickBooksCustomerExportPanel({connectionId,customers,canManage}:{connectionId:string;customers:QuickBooksLocalCustomer[];canManage:boolean}){
 const [rows,setRows]=useState<CustomerExportJob[]|null>(null);
 const [truncated,setTruncated]=useState(false);
 const [customer,setCustomer]=useState("");
 const [reason,setReason]=useState("");
 const [confirm,setConfirm]=useState("");
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState("");
 const inFlight=useRef(false);
 const endpoint="/api/platform/accounting/quickbooks/customer-exports";
 async function load(){
  setRows(null);setConfirm("");
  const response=await fetch(endpoint+"?"+new URLSearchParams({connectionId}),{credentials:"same-origin",cache:"no-store"});
  const body=await response.json();
  if(!response.ok||!Array.isArray(body.data))throw new Error("Unavailable");
  setRows(body.data);setTruncated(body.truncated===true);
 }
 async function run(action:"refresh"|"queue"|"execute"){
  if(inFlight.current)return;
  if(action!=="refresh"&&!canManage)return;
  inFlight.current=true;setBusy(true);setNotice("");
  try{
   if(action==="queue"&&customers.some(c=>c.id===customer)&&reason.trim()){
    const result=await submitWorkspaceChange(endpoint,{action:"QUEUE",connectionId,customerAccountId:customer,reason:reason.trim()},"Export approval not confirmed.");
    setNotice(result.status==="saved"?"Export request recorded. Execution requires separate confirmation.":"Approval not confirmed. Review the register before retrying.");
    setCustomer("");setReason("");
   }
   if(action==="execute"&&rows?.some(row=>row.id===confirm&&row.status==="PENDING")){
    const response=await fetch(endpoint,{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"EXECUTE",jobId:confirm})});
    const body=await response.json();
    setNotice(response.ok&&body.data?.status==="SUCCEEDED"?"Customer export completed. Refresh the mapping register.":response.ok&&body.data?.status==="REVIEW_REQUIRED"?"Review required. Do not repeat the external creation request.":"Execution not confirmed. Review the register before taking further action.");
   }
   await load();
  }catch{setRows(null);setConfirm("");setNotice("Operation unavailable or unconfirmed. Refresh the register before taking further action.");}
  finally{inFlight.current=false;setBusy(false);}
 }
 return <details>
  <summary>Customer export requests</summary>
  <p>Sandbox only. Approval records a request; execution separately sends the customer display name to QuickBooks.</p>
  <button type="button" disabled={busy} onClick={()=>void run("refresh")}>Refresh export register</button>
  {notice&&<p role="status">{notice}</p>}
  {canManage&&<form onSubmit={event=>{event.preventDefault();void run("queue");}}>
   <label>Customer to export <select required disabled={busy} value={customer} onChange={event=>{setCustomer(event.target.value);setReason("");setConfirm("");}}>
    <option value="">Select customer</option>
    {customers.map(c=><option key={c.id} value={c.id}>{c.displayName} · {c.accountCode}</option>)}
   </select></label>
   <label>Export approval reason <textarea required maxLength={1000} disabled={busy} value={reason} onChange={event=>setReason(event.target.value)}/></label>
   <button type="submit" disabled={busy||!customer||!reason.trim()}>Approve export request</button>
  </form>}
  {rows&&<div>
   {truncated&&<p>Showing the first 500 requests.</p>}
   {rows.length===0&&<p>No customer export requests.</p>}
   {rows.map(job=><div key={job.id}>
    <p><strong>{customers.find(c=>c.id===job.sourceKey)?.displayName??job.sourceKey}</strong> — {job.status.replaceAll("_"," ")}</p>
    <p>Request {job.requestId} · Attempts {job.attemptCount} · Updated {new Date(job.updatedAt).toLocaleString()}</p>
    {job.lastErrorCode&&<p>{job.lastErrorCode.replaceAll("_"," ")}</p>}
    {job.status==="REVIEW_REQUIRED"&&<p role="alert">Verify the customer in QuickBooks before any further action. Automatic retry is disabled.</p>}
    {canManage&&job.status==="PENDING"&&<button type="button" disabled={busy} onClick={()=>setConfirm(job.id)}>Review execution</button>}
    {canManage&&job.status==="PENDING"&&confirm===job.id&&<div>
     <p>Confirm sending this customer to the connected QuickBooks sandbox. An existing customer candidate will require review.</p>
     <button type="button" disabled={busy} onClick={()=>void run("execute")}>Confirm export execution</button>
     <button type="button" disabled={busy} onClick={()=>setConfirm("")}>Cancel</button>
    </div>}
   </div>)}
  </div>}
 </details>;
}

type AccountingServiceItem={id:string;name:string;incomeAccountId:string};
type AccountingItemMapping={purpose:string;externalItemId:string;externalItemName:string;createdAt:string};
function QuickBooksItemPanel({connectionId,canManage}:{connectionId:string;canManage:boolean}){
 const [mapping,setMapping]=useState<AccountingItemMapping[]|null>(null);
 const [items,setItems]=useState<AccountingServiceItem[]>([]);
 const [selected,setSelected]=useState("");
 const [reason,setReason]=useState("");
 const [truncated,setTruncated]=useState(false);
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState("");
 const inFlight=useRef(false);
 const endpoint="/api/platform/accounting/quickbooks/items";
 const chosen=items.find(item=>item.id===selected);
 function clear(){setItems([]);setSelected("");setReason("");setTruncated(false);}
 async function load(){
  setMapping(null);clear();
  const response=await fetch(endpoint+"?"+new URLSearchParams({connectionId}),{credentials:"same-origin",cache:"no-store"});
  const body=await response.json();
  if(!response.ok||!Array.isArray(body.data))throw new Error("Unavailable");
  setMapping(body.data);
 }
 async function run(action:"load"|"discover"|"save"){
  if(inFlight.current||action!=="load"&&!canManage)return;
  inFlight.current=true;setBusy(true);setNotice("");
  try{
   if(action==="load")await load();
   if(action==="discover"&&mapping?.length===0){
    clear();
    const response=await fetch(endpoint+"?"+new URLSearchParams({connectionId,discover:"true"}),{credentials:"same-origin",cache:"no-store"});
    const body=await response.json();
    if(!response.ok||!Array.isArray(body.data))throw new Error("Unavailable");
    setItems(body.data);setTruncated(body.truncated===true);
    if(!body.data.length)setNotice("No eligible active service items found.");
   }
   if(action==="save"&&mapping?.length===0&&chosen&&reason.trim()){
    const result=await submitWorkspaceChange(endpoint,{connectionId,externalItemId:chosen.id,expectedName:chosen.name,reason:reason.trim()},"Configuration not confirmed.");
    setNotice(result.status==="saved"?"Subscription service item saved.":"Configuration not confirmed. Review saved configuration before retrying.");
    await load();
   }
  }catch{clear();setNotice("Accounting configuration unavailable or unconfirmed. Refresh before retrying.");}
  finally{inFlight.current=false;setBusy(false);}
 }
 return <details>
  <summary>Subscription accounting configuration</summary>
  <p>Choose an existing QuickBooks service item for subscription charges. This does not create an income account or establish tax treatment.</p>
  <button type="button" disabled={busy} onClick={()=>void run("load")}>Refresh accounting configuration</button>
  {notice&&<p role="status">{notice}</p>}
  {mapping&&<div>
   {mapping.length===0?<p>No subscription service item configured.</p>:mapping.map(item=><p key={item.purpose}>{item.externalItemName} · QuickBooks item {item.externalItemId} · Configured {new Date(item.createdAt).toLocaleString()}</p>)}
   {canManage&&mapping.length===0&&<div>
    <button type="button" disabled={busy} onClick={()=>void run("discover")}>Discover active service items</button>
    {truncated&&<p>Only the first 500 service items are shown.</p>}
    {items.length>0&&<label>Subscription service item <select disabled={busy} value={selected} onChange={event=>{setSelected(event.target.value);setReason("");}}>
     <option value="">Select service item</option>
     {items.map(item=><option key={item.id} value={item.id}>{item.name} · Item {item.id} · Income account {item.incomeAccountId}</option>)}
    </select></label>}
    {chosen&&<form onSubmit={event=>{event.preventDefault();void run("save");}}>
     <p>Confirm {chosen.name} (item {chosen.id}, income account {chosen.incomeAccountId}) for subscription charges. Verify the income account in QuickBooks before saving.</p>
     <label>Configuration reason <textarea required maxLength={1000} disabled={busy} value={reason} onChange={event=>setReason(event.target.value)}/></label>
     <button type="submit" disabled={busy||!reason.trim()}>Confirm subscription service item</button>
     <button type="button" disabled={busy} onClick={()=>{setSelected("");setReason("");}}>Cancel</button>
    </form>}
   </div>}
  </div>}
 </details>;
}

type InvoiceExportReadiness={id:string;preparationEligible:boolean;blockers:string[];executionEnabled:boolean;executionBlockers:string[];invoice:{invoiceNumber:string;externalInvoiceId:string|null;jobStatus:string|null;baseAmountCents:number;currency:string;externalCustomerId:string|null;externalItemId:string|null;externalTaxCodeId:string|null;taxConfigurationRevision:number|null}};
function QuickBooksInvoiceReadinessPanel({connectionId,canManage}:{connectionId:string;canManage:boolean}){
 const [search,setSearch]=useState("");
 const [applied,setApplied]=useState("");
 const [offset,setOffset]=useState(0);
 const [more,setMore]=useState(false);
 const [rows,setRows]=useState<InvoiceRegisterRow[]|null>(null);
 const [selected,setSelected]=useState("");
 const [result,setResult]=useState<InvoiceExportReadiness|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const inFlight=useRef(false);
 async function load(term:string,nextOffset:number){
  if(inFlight.current)return;
  inFlight.current=true;setBusy(true);setError("");setRows(null);setSelected("");setResult(null);setMore(false);
  try{
   const response=await fetch("/api/platform/invoices?"+new URLSearchParams({search:term,offset:String(nextOffset)}),{credentials:"same-origin",cache:"no-store"});
   const body=await response.json();
   if(!response.ok||!Array.isArray(body.data))throw new Error("Unavailable");
   setRows(body.data);setMore(body.hasMore===true);setApplied(term);setOffset(nextOffset);
  }catch{setError("Invoice search unavailable. Refresh to retry.");}
  finally{inFlight.current=false;setBusy(false);}
 }
 async function inspect(){
  if(inFlight.current||!selected)return;
  inFlight.current=true;setBusy(true);setError("");setResult(null);
  try{
   const response=await fetch("/api/platform/accounting/quickbooks/invoice-readiness?"+new URLSearchParams({connectionId,invoiceId:selected}),{credentials:"same-origin",cache:"no-store"});
   const body=await response.json();
   if(!response.ok||body.data?.id!==selected||!Array.isArray(body.data.blockers)||!Array.isArray(body.data.executionBlockers))throw new Error("Unavailable");
   setResult(body.data);
  }catch{setError("Readiness inspection unavailable. Refresh to retry.");}
  finally{inFlight.current=false;setBusy(false);}
 }
 const labels:Record<string,string>={ISSUED_INVOICE_REQUIRED:"Invoice must be issued",UNSUPPORTED_CURRENCY:"Only USD is supported",POSITIVE_AMOUNT_REQUIRED:"Positive invoice amount required",CUSTOMER_MAPPING_REQUIRED:"Customer mapping required",SERVICE_ITEM_MAPPING_REQUIRED:"Subscription service item required",CONNECTION_AUTHORIZATION_REQUIRED:"Connection authorization required",ALREADY_MAPPED:"Invoice already mapped",EXPORT_REQUEST_EXISTS:"Export request already exists",HISTORICAL_SETTLEMENT_REVIEW_REQUIRED:"Historical payments or credits require review",TAX_TREATMENT_NOT_CONFIGURED:"Tax treatment not configured",TAX_REVIEW_REQUIRED:"Tax review required before preparation",TAX_CODE_MAPPING_REQUIRED:"Verified QuickBooks tax code mapping required",INVOICE_LEVEL_TAX_VERIFICATION_REQUIRED:"Invoice-level tax verification required",EXTERNAL_EXPORT_NOT_ENABLED:"External export not enabled"};
 return <details>
  <summary>Invoice export readiness</summary>
  <p>Read-only inspection. No invoice is created or transmitted to QuickBooks.</p>
  <form onSubmit={event=>{event.preventDefault();void load(search.trim(),0);}}>
   <label>Search invoice number or customer <input disabled={busy} maxLength={120} value={search} onChange={event=>{setSearch(event.target.value);setResult(null);}}/></label>
   <button type="submit" disabled={busy}>Search / refresh invoices</button>
  </form>
  {error&&<p role="alert">{error}</p>}
  {rows&&<div>
   <p>{rows.length?"Showing invoices "+(offset+1)+"–"+(offset+rows.length):"No matching invoices."}</p>
   <label>Invoice <select disabled={busy} value={selected} onChange={event=>{setSelected(event.target.value);setResult(null);setError("");}}>
    <option value="">Select invoice</option>
    {rows.map(row=><option key={row.id} value={row.id}>{row.invoiceNumber} · {row.customerName} · {row.status} · {money(row.currency,row.baseAmountCents)}</option>)}
   </select></label>
   <button type="button" disabled={busy||!selected} onClick={()=>void inspect()}>Inspect export readiness</button>
   <button type="button" disabled={busy||offset===0} onClick={()=>void load(applied,Math.max(0,offset-50))}>Previous invoices</button>
   <button type="button" disabled={busy||!more} onClick={()=>void load(applied,offset+50)}>Next invoices</button>
  </div>}
  {result&&result.id===selected&&<div role="status">
   <strong>Invoice {result.invoice.invoiceNumber}: {result.preparationEligible?"Eligible for preparation":"Preparation blocked"}</strong>
   {result.blockers.length>0&&<ul>{result.blockers.map(code=><li key={code}>{labels[code]??code}</li>)}</ul>}
   {result.invoice.externalInvoiceId&&<p>Mapped QuickBooks invoice: {result.invoice.externalInvoiceId}</p>}
   {result.invoice.jobStatus&&<p>Export request status: {result.invoice.jobStatus}</p>}
   <p>External execution: {result.executionEnabled?"Enabled":"Disabled"}</p>
   <ul>{result.executionBlockers.map(code=><li key={code}>{labels[code]??code}</li>)}</ul>
   <p>Point-in-time inspection; refresh before any future export approval.</p>
   {canManage&&result.preparationEligible&&<QuickBooksInvoiceApproval key={result.id} connectionId={connectionId} readiness={result} disabled={busy} onRefresh={inspect}/>}

  </div>}
 </details>;
}

function QuickBooksInvoiceApproval({connectionId,readiness,disabled,onRefresh}:{connectionId:string;readiness:InvoiceExportReadiness;disabled:boolean;onRefresh:()=>Promise<void>}){
 const [tax,setTax]=useState("");
 const [reason,setReason]=useState("");
 const [confirmed,setConfirmed]=useState(false);
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState("");
 const [submitted,setSubmitted]=useState(false);
 const inFlight=useRef(false);
 const i=readiness.invoice;
 return <form onSubmit={async event=>{
  event.preventDefault();
  if(disabled||inFlight.current||submitted||!confirmed||!tax.trim()||!reason.trim()||!i.externalCustomerId||!i.externalItemId||!i.externalTaxCodeId||i.taxConfigurationRevision===null)return;
  inFlight.current=true;setBusy(true);setNotice("");
  try{
   const result=await submitWorkspaceChange("/api/platform/accounting/quickbooks/invoice-exports",{connectionId,invoiceId:readiness.id,expectedInvoiceNumber:i.invoiceNumber,expectedAmountCents:i.baseAmountCents,expectedCustomerId:i.externalCustomerId,expectedItemId:i.externalItemId,expectedTaxCodeId:i.externalTaxCodeId,expectedTaxConfigurationRevision:i.taxConfigurationRevision,taxVerificationReason:tax.trim(),approvalReason:reason.trim()},"Export approval not confirmed.");
   setSubmitted(true);
   setNotice(result.status==="saved"?"Export request queued. No external invoice created.":"Approval not confirmed. Inspect readiness and the export register before retrying.");
  }catch{setSubmitted(true);setNotice("Approval outcome unconfirmed. Inspect readiness before retrying.");}
  finally{inFlight.current=false;setBusy(false);}
 }}>
  <fieldset disabled={disabled||busy||submitted}>
   <legend>Approve sandbox invoice export</legend>
   <p>Invoice {i.invoiceNumber} · {money(i.currency,i.baseAmountCents)} · Customer {i.externalCustomerId} · Service item {i.externalItemId} · Tax code {i.externalTaxCodeId??"Not mapped"} · Tax revision {i.taxConfigurationRevision??"Not configured"}</p>
   <label>Invoice-level non-taxable verification and supporting basis <textarea required maxLength={1000} value={tax} onChange={e=>{setTax(e.target.value);setConfirmed(false);}}/></label>
   <label>Approval reason <textarea required maxLength={1000} value={reason} onChange={e=>{setReason(e.target.value);setConfirmed(false);}}/></label>
   <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> I confirm the invoice details and sandbox tax verification.</label>
   <button type="submit" disabled={!confirmed||!tax.trim()||!reason.trim()||!i.externalTaxCodeId}>Approve and queue export</button>
  </fieldset>
  {notice&&<p role="status">{notice}</p>}
  {submitted&&<button type="button" disabled={disabled||busy} onClick={()=>void onRefresh()}>Refresh invoice readiness</button>}
 </form>;
}
type InvoiceExportRegisterRow={id:string;requestId:string;invoiceNumber:string;amountCents:number;currency:string;externalCustomerId:string;externalItemId:string;externalTaxCodeId:string|null;taxConfigurationRevision:number;status:string;approvedAt:string;updatedAt:string;lastErrorCode:string|null;externalInvoiceId:string|null};
function QuickBooksInvoiceExportRegister({connectionId,canManage}:{connectionId:string;canManage:boolean}){
 const [rows,setRows]=useState<InvoiceExportRegisterRow[]|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const [truncated,setTruncated]=useState(false);
 const [enabled,setEnabled]=useState(false);
 const [selected,setSelected]=useState("");
 const [confirmed,setConfirmed]=useState(false);
 const [notice,setNotice]=useState("");
 const inFlight=useRef(false);
 async function load(){
  if(inFlight.current)return;
  inFlight.current=true;setBusy(true);setRows(null);setError("");setTruncated(false);setEnabled(false);setSelected("");setConfirmed(false);
  try{
   const response=await fetch("/api/platform/accounting/quickbooks/invoice-exports?"+new URLSearchParams({connectionId}),{credentials:"same-origin",cache:"no-store"});
   const body=await response.json();
   if(!response.ok||!Array.isArray(body.data))throw new Error("Unavailable");
   setRows(body.data);setTruncated(body.truncated===true);setEnabled(body.executionEnabled===true);
  }catch{setError("Invoice export register unavailable. Refresh to retry.");}
  finally{inFlight.current=false;setBusy(false);}
 }
 async function execute(){
  if(inFlight.current||!canManage||!enabled||!confirmed||!rows?.some(r=>r.id===selected&&r.status==="PENDING"&&r.externalTaxCodeId&&!r.externalInvoiceId))return;
  inFlight.current=true;setBusy(true);setNotice("");setConfirmed(false);setSelected("");setRows(null);setEnabled(false);
  try{
   const response=await fetch("/api/platform/accounting/quickbooks/invoice-exports",{method:"PATCH",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"EXECUTE",jobId:selected,confirmed:true})});
   const body=await response.json();
   setNotice(response.ok&&body.data?.status==="SUCCEEDED"?"Sandbox invoice created and mapped.":response.ok&&body.data?.status==="REVIEW_REQUIRED"?"Invoice requires manual review. Do not retry.":"Execution outcome not confirmed. Refresh and reconcile before any further action.");
  }catch{setNotice("Execution outcome not confirmed. Refresh and reconcile before any further action.");}
  finally{inFlight.current=false;setBusy(false);}
  await load();
 }
 return <details>
  <summary>Invoice export request register</summary>
  <p>{enabled?"Sandbox execution enabled. Transmission creates an external sandbox invoice.":"External execution is disabled or status has not been loaded."}</p>
  {notice&&<p role="status">{notice}</p>}
  <button type="button" disabled={busy} onClick={()=>void load()}>Refresh export requests</button>
  {error&&<p role="alert">{error}</p>}
  {truncated&&<p>Showing the latest 500 requests.</p>}
  {rows&&<div>{rows.length===0?<p>No approved requests.</p>:rows.map(row=><div key={row.id}>
   <strong>Invoice {row.invoiceNumber} · {row.status}</strong>
   <p>{money(row.currency,row.amountCents)} · Customer {row.externalCustomerId} · Service item {row.externalItemId} · Approved tax code {row.externalTaxCodeId??"Missing — review required"} · Tax revision {row.taxConfigurationRevision}</p>
   <p>Approved: {row.approvedAt} · Updated: {row.updatedAt}</p>
   <p>Request: {row.requestId}{row.lastErrorCode?" · "+row.lastErrorCode:""}</p>
   {row.externalInvoiceId&&<p>QuickBooks invoice ID: {row.externalInvoiceId}</p>}
   {row.status==="REVIEW_REQUIRED"&&<p>Manual reconciliation required. Do not retry.</p>}
   {canManage&&enabled&&row.status==="PENDING"&&row.externalTaxCodeId&&!row.externalInvoiceId&&<div>
    <button type="button" disabled={busy} onClick={()=>{setSelected(row.id);setConfirmed(false);}}>Review sandbox transmission</button>
    {selected===row.id&&<div><label><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> Confirm creation of this invoice in QuickBooks sandbox.</label>
    <button type="button" disabled={busy||!confirmed} onClick={()=>void execute()}>Create sandbox invoice</button>
    <button type="button" disabled={busy} onClick={()=>{setSelected("");setConfirmed(false);}}>Cancel</button></div>}
   </div>}
  </div>)}</div>}
 </details>;
}

type TaxCodeCandidate={id:string;name:string;taxable:boolean|null;nonTaxableCandidate:boolean};
type TaxRevision={revision:number;treatment:string;externalTaxCodeId:string|null;externalTaxCodeName:string|null;reason:string;mappingReason:string|null;createdAt:string;mappedAt:string|null};
type TaxRevisionRegister={locked:boolean;authorized:boolean;canChange:boolean;history:TaxRevision[]};
function QuickBooksTaxPanel({connectionId,canManage}:{connectionId:string;canManage:boolean}){
 const [register,setRegister]=useState<TaxRevisionRegister|null>(null);
 const [editing,setEditing]=useState(false);
 const [treatment,setTreatment]=useState("");
 const [codes,setCodes]=useState<TaxCodeCandidate[]>([]);
 const [selected,setSelected]=useState("");
 const [reason,setReason]=useState("");
 const [confirmed,setConfirmed]=useState(false);
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState("");
 const [truncated,setTruncated]=useState(false);
 const inFlight=useRef(false);
 const endpoint="/api/platform/accounting/quickbooks/tax-revisions";
 const labels:Record<string,string>={NON_TAXABLE_CONFIRMED:"Non-taxable confirmed for sandbox",TAX_REVIEW_REQUIRED:"Tax review required"};
 const active=register?.history[0];
 const chosen=codes.find(c=>c.id===selected&&c.taxable===false);
 const writable=canManage&&register?.canChange===true;
 function clear(){setEditing(false);setTreatment("");setReason("");setConfirmed(false);setCodes([]);setSelected("");setTruncated(false);}
 async function load(){
  setRegister(null);clear();
  const response=await fetch(endpoint+"?"+new URLSearchParams({connectionId}),{credentials:"same-origin",cache:"no-store"});
  const body=await response.json();
  if(!response.ok||!Array.isArray(body.data?.history))throw new Error("Unavailable");
  setRegister(body.data);
 }
 async function run(action:"load"|"discover"|"save"){
  if(inFlight.current||action!=="load"&&!writable)return;
  if(action==="save"&&(!editing||!confirmed||!reason.trim()||!labels[treatment]||treatment==="NON_TAXABLE_CONFIRMED"&&!chosen))return;
  inFlight.current=true;setBusy(true);setNotice("");
  try{
   if(action==="load")await load();
   if(action==="discover"){
    setCodes([]);setSelected("");setConfirmed(false);setTruncated(false);
    const response=await fetch("/api/platform/accounting/quickbooks/tax-codes?"+new URLSearchParams({connectionId,discover:"true"}),{credentials:"same-origin",cache:"no-store"});
    const body=await response.json();
    if(!response.ok||!Array.isArray(body.data))throw new Error("Unavailable");
    const candidates=(body.data as TaxCodeCandidate[]).filter(c=>c.taxable===false&&c.nonTaxableCandidate===true);
    setCodes(candidates);setTruncated(body.truncated===true);
    if(!candidates.length)setNotice("No explicitly non-taxable active codes found.");
   }
   if(action==="save"){
    const result=await submitWorkspaceChange(endpoint,{connectionId,expectedRevision:active?.revision??null,expectedTaxCodeId:active?.externalTaxCodeId??null,treatment,code:treatment==="NON_TAXABLE_CONFIRMED"&&chosen?{id:chosen.id,name:chosen.name}:null,reason:reason.trim(),confirmed:true},"Tax configuration not confirmed.");
    if(result.status==="rejected"){setNotice(result.message);return;}
    setNotice(result.status==="saved"?"Sandbox tax configuration saved. Refresh invoice readiness before approval.":"Save not confirmed. Refresh the saved configuration before retrying.");
    await load();
   }
  }catch{setRegister(null);clear();setNotice("Tax configuration unavailable or unconfirmed. Refresh before retrying.");}
  finally{inFlight.current=false;setBusy(false);}
 }
 return <details>
  <summary>Sandbox invoice tax setup and history</summary>
  <p>Record the tax decision and verified code together. This does not establish legal tax treatment or authorize an external invoice.</p>
  <button type="button" disabled={busy} onClick={()=>void run("load")}>Refresh tax setup</button>
  {notice&&<p role="status">{notice}</p>}
  {register&&<div>
   {active?<div><strong>{labels[active.treatment]??active.treatment} · Revision {active.revision}</strong>
    <p>{active.externalTaxCodeId?active.externalTaxCodeName+" · Code "+active.externalTaxCodeId:"No active tax code. Invoice export cannot be approved."}</p>
    <p>Reason: {active.reason} · {new Date(active.createdAt).toLocaleString()}</p>
    {active.mappingReason&&active.mappingReason!==active.reason&&<p>Mapping reason: {active.mappingReason}</p>}
   </div>:<p>No tax decision recorded.</p>}
   {register.locked?<p>Tax setup permanently locked by invoice-export or mapping evidence. Further changes require a governed financial recovery process.</p>:!register.authorized?<p>Sandbox authorization required before recording a decision.</p>:!register.canChange?<p>Sandbox configuration changes are disabled.</p>:null}
   {writable&&!editing&&<button type="button" disabled={busy} onClick={()=>{clear();setEditing(true);}}> {active?"Revise tax setup":"Set up invoice tax"} </button>}
   {writable&&editing&&<form onSubmit={event=>{event.preventDefault();void run("save");}}>
    <fieldset disabled={busy}>
     <legend>{active?"Record a replacement decision":"Record initial decision"}</legend>
     <label>Tax treatment <select required value={treatment} onChange={e=>{setTreatment(e.target.value);setCodes([]);setSelected("");setConfirmed(false);setTruncated(false);}}>
      <option value="">Select tax treatment</option>
      <option value="TAX_REVIEW_REQUIRED">Tax review required — block invoice preparation</option>
      <option value="NON_TAXABLE_CONFIRMED">Non-taxable confirmed for sandbox</option>
     </select></label>
     {treatment==="NON_TAXABLE_CONFIRMED"&&<>
      <button type="button" disabled={busy} onClick={()=>void run("discover")}>Discover verified non-taxable codes</button>
      {truncated&&<p>Discovery limited to the first 500 tax codes.</p>}
      {codes.length>0&&<label>Non-taxable code <select required value={selected} onChange={e=>{setSelected(e.target.value);setConfirmed(false);}}><option value="">Select code</option>{codes.map(c=><option key={c.id} value={c.id}>{c.name} · Code {c.id}</option>)}</select></label>}
     </>}
     <label>Decision reason and supporting basis <textarea required maxLength={1000} value={reason} onChange={e=>{setReason(e.target.value);setConfirmed(false);}}/></label>
     <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> Confirm this sandbox decision. Previous decisions remain in history; invoice evidence locks further changes.</label>
     <button type="submit" disabled={!labels[treatment]||!reason.trim()||!confirmed||treatment==="NON_TAXABLE_CONFIRMED"&&!chosen}>Save tax setup</button>
     <button type="button" onClick={clear}>Cancel</button>
    </fieldset>
   </form>}
   {register.history.length>1&&<details><summary>Previous tax decisions ({register.history.length-1})</summary>{register.history.slice(1).map(record=><div key={record.revision}>
    <strong>Revision {record.revision} · {labels[record.treatment]??record.treatment}</strong>
    <p>{record.externalTaxCodeId?record.externalTaxCodeName+" · Code "+record.externalTaxCodeId:"No active code"} · {new Date(record.createdAt).toLocaleString()}</p>
    <p>{record.reason}</p>{record.mappingReason&&record.mappingReason!==record.reason&&<p>Mapping reason: {record.mappingReason}</p>}
   </div>)}</details>}
  </div>}
 </details>;
}

type PaymentCandidate={externalPaymentId:string;transactionDate:string;externalCustomerId:string;currency:string|null;totalAmount:number};
type VerifiedPayment={payment:PaymentCandidate;externalVersion:string;latestApproval:{id:string;revision:number;withdrawn:boolean}|null;matching:{preparationEligible:boolean;blockers:string[];matches:Array<{externalInvoiceId:string;invoiceId:string|null;amountCents:number;remainingCents:number|null;issues:string[]}>}};
type PaymentApprovalRow={id:string;externalPaymentId:string;amountCents:number;currency:string;transactionDate:string;status:string;allocationCount:number;postedCount:number;revision:number;previousApprovalId:string|null;canWithdraw:boolean;withdrawalReason:string|null;withdrawnAt:string|null};
function QuickBooksPaymentPanel({connectionId,canManage,canWithdraw}:{connectionId:string;canManage:boolean;canWithdraw:boolean}){
 const endpoint="/api/platform/accounting/quickbooks/payments";
 const [candidates,setCandidates]=useState<PaymentCandidate[]>([]);
 const [next,setNext]=useState<number|null>(1);
 const [verified,setVerified]=useState<VerifiedPayment|null>(null);
 const [rows,setRows]=useState<PaymentApprovalRow[]|null>(null);
 const [enabled,setEnabled]=useState(false);
 const [reason,setReason]=useState("");
 const [confirmed,setConfirmed]=useState(false);
 const [selected,setSelected]=useState("");
 const [executeConfirmed,setExecuteConfirmed]=useState(false);
 const [withdrawId,setWithdrawId]=useState("");
 const [withdrawReason,setWithdrawReason]=useState("");
 const [withdrawConfirmed,setWithdrawConfirmed]=useState(false);
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState("");
 const [truncated,setTruncated]=useState(false);
 const lock=useRef(false);
 function clearReview(){setVerified(null);setReason("");setConfirmed(false);setSelected("");setExecuteConfirmed(false);setWithdrawId("");setWithdrawReason("");setWithdrawConfirmed(false);}
 async function request(method:string,input?:object){
 const response=await fetch(endpoint+(method==="GET"?"?"+new URLSearchParams({connectionId}):""),{method,credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},...(input?{body:JSON.stringify(input)}:{})});
 const body=await response.json();if(!response.ok)throw new Error(body.error??"Request unavailable");return body;
 }
 async function run(action:"DISCOVER"|"VERIFY"|"APPROVE"|"EXECUTE"|"WITHDRAW"|"REGISTER",paymentId?:string,position=1){
 if(lock.current||(action==="WITHDRAW"?!canWithdraw:action!=="REGISTER"&&!canManage))return;
 const review=verified;const approvalId=selected;const withdrawal={id:withdrawId,reason:withdrawReason.trim(),confirmed:withdrawConfirmed};
 if(action==="APPROVE"&&(!review?.matching.preparationEligible||review.latestApproval&&!review.latestApproval.withdrawn||!confirmed||!reason.trim()))return;
 if(action==="EXECUTE"&&(!enabled||!executeConfirmed||!rows?.some(r=>r.id===approvalId&&r.status==="APPROVED")))return;
 if(action==="WITHDRAW"&&(!withdrawal.confirmed||!withdrawal.reason||!rows?.some(r=>r.id===withdrawal.id&&r.canWithdraw)))return;
 lock.current=true;setBusy(true);setNotice("");clearReview();
 try{
 if(action==="DISCOVER"){setCandidates([]);setNext(null);const body=await request("POST",{action,connectionId,startPosition:position});setCandidates(body.data);setNext(body.nextPosition);}
 if(action==="VERIFY"){const body=await request("POST",{action,connectionId,externalPaymentId:paymentId});setVerified(body.data);}
 if(action==="APPROVE"&&review){const body=await request("POST",{action,connectionId,externalPaymentId:review.payment.externalPaymentId,expectedPreviousApprovalId:review.latestApproval?.id??null,expectedVersion:review.externalVersion,expectedCustomerId:review.payment.externalCustomerId,expectedDate:review.payment.transactionDate,expectedAmountCents:Math.round(review.payment.totalAmount*100),expectedAllocations:review.matching.matches.map(m=>({externalInvoiceId:m.externalInvoiceId,invoiceId:m.invoiceId,amountCents:m.amountCents})),approvalReason:reason,confirmed:true});setNotice(body.data?.status==="APPROVED"?"Payment approved. No ledger posting yet.":"Approval outcome unconfirmed. Refresh register.");}
 if(action==="EXECUTE"){const body=await request("PATCH",{action,approvalId,confirmed:true});setNotice(body.data?.status==="SUCCEEDED"?"Payment allocations posted to the local ledger.":"Posting outcome unconfirmed. Refresh register before further action.");}
 if(action==="WITHDRAW"){const body=await request("PATCH",{action,connectionId,approvalId:withdrawal.id,reason:withdrawal.reason,confirmed:true});setNotice(body.data?.status==="WITHDRAWN"?"Unposted approval withdrawn. Verify the payment again to create a replacement approval. No ledger changes.":"Withdrawal unconfirmed. Refresh approval history.");}
 if(action==="REGISTER"||action==="APPROVE"||action==="EXECUTE"||action==="WITHDRAW"){setRows(null);setEnabled(false);const body=await request("GET");setRows(body.data);setEnabled(body.executionEnabled===true);setTruncated(body.truncated===true);}
 }catch(error){setNotice(error instanceof Error?error.message+" Refresh the register before further action.":"Operation not confirmed. Refresh the register and verify payment status before further action.");setRows(null);setEnabled(false);}
 finally{lock.current=false;setBusy(false);}
 }
 return <details><summary>QuickBooks payment reconciliation</summary>
 <p>Sandbox only. Review and approve external payments before posting to the local invoice ledger. No funds are transferred.</p>
 {notice&&<p role="status">{notice}</p>}
 {canManage&&<div><button type="button" disabled={busy} onClick={()=>void run("DISCOVER")}>Discover payments</button>
 {next!==null&&next>1&&<button type="button" disabled={busy} onClick={()=>void run("DISCOVER",undefined,next)}>Next payment page</button>}
 {candidates.map(p=><div key={p.externalPaymentId}><p>Payment {p.externalPaymentId} · {p.transactionDate} · {money(p.currency,Math.round(p.totalAmount*100))} · Customer {p.externalCustomerId}</p><button type="button" disabled={busy} onClick={()=>void run("VERIFY",p.externalPaymentId)}>Verify payment</button></div>)}
 {verified&&<div><strong>Verified payment {verified.payment.externalPaymentId}</strong><p>Version {verified.externalVersion} · {verified.payment.transactionDate} · Customer {verified.payment.externalCustomerId} · {money(verified.payment.currency,Math.round(verified.payment.totalAmount*100))}</p>
 {verified.matching.blockers.map(b=><p key={b}>{b}</p>)}
 {verified.matching.matches.map(m=><div key={m.externalInvoiceId}><p>QuickBooks invoice {m.externalInvoiceId} · Local invoice {m.invoiceId??"Not mapped"} · Allocation {money("USD",m.amountCents)} · Remaining {money("USD",m.remainingCents)}</p><p>{m.issues.join(", ")}</p></div>)}
 {verified.latestApproval&&!verified.latestApproval.withdrawn&&<p>A current approval already exists (revision {verified.latestApproval.revision}). Review the approval register before proceeding.</p>}
 {verified.latestApproval?.withdrawn&&<p>Previous revision {verified.latestApproval.revision} is withdrawn. A new approval will preserve its history.</p>}
 {verified.matching.preparationEligible&&(!verified.latestApproval||verified.latestApproval.withdrawn)&&<div><label>Approval justification <textarea value={reason} maxLength={1000} disabled={busy} onChange={e=>setReason(e.target.value)}/></label><label><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> I approve these verified payment allocations.</label><button type="button" disabled={busy||!confirmed||!reason.trim()} onClick={()=>void run("APPROVE")}>Approve payment</button></div>}
 <button type="button" disabled={busy} onClick={clearReview}>Cancel review</button></div>}</div>}
 <button type="button" disabled={busy} onClick={()=>void run("REGISTER")}>Refresh payment approval register</button>
 <p>{enabled?"Sandbox ledger posting enabled.":"Ledger posting disabled or status not loaded."}</p>
 {truncated&&<p>Showing up to 500 current and historical approvals, current first.</p>}
 {rows?.map(r=><div key={r.id}><strong>Payment {r.externalPaymentId} · Revision {r.revision} · {r.status}</strong><p>{money(r.currency,r.amountCents)} · {r.transactionDate} · {r.postedCount} of {r.allocationCount} allocations posted</p>
 {r.withdrawnAt&&<p>Withdrawn: {new Date(r.withdrawnAt).toLocaleString()} · {r.withdrawalReason}</p>}
 {canManage&&r.status==="WITHDRAWN"&&!rows?.some(other=>other.externalPaymentId===r.externalPaymentId&&other.revision>r.revision)&&<button type="button" disabled={busy} onClick={()=>void run("VERIFY",r.externalPaymentId)}>Verify for replacement approval</button>}
 {canWithdraw&&r.canWithdraw&&<div><button type="button" disabled={busy} onClick={()=>{clearReview();setWithdrawId(r.id);}}>Withdraw unposted approval</button>
 {withdrawId===r.id&&<div><label>Withdrawal reason <textarea required maxLength={1000} value={withdrawReason} disabled={busy} onChange={e=>{setWithdrawReason(e.target.value);setWithdrawConfirmed(false);}}/></label>
 <label><input type="checkbox" checked={withdrawConfirmed} disabled={busy} onChange={e=>setWithdrawConfirmed(e.target.checked)}/> Confirm withdrawal without reversing or changing the ledger.</label>
 <button type="button" disabled={busy||!withdrawReason.trim()||!withdrawConfirmed} onClick={()=>void run("WITHDRAW")}>Confirm withdrawal</button><button type="button" disabled={busy} onClick={clearReview}>Cancel</button></div>}</div>}
 {canManage&&enabled&&r.status==="APPROVED"&&<div><button type="button" disabled={busy} onClick={()=>{clearReview();setSelected(r.id);}}>Review ledger posting</button>
 {selected===r.id&&<div><label><input type="checkbox" checked={executeConfirmed} disabled={busy} onChange={e=>setExecuteConfirmed(e.target.checked)}/> Confirm posting this approved payment to the local ledger.</label><button type="button" disabled={busy||!executeConfirmed} onClick={()=>void run("EXECUTE")}>Post approved payment</button><button type="button" disabled={busy} onClick={clearReview}>Cancel</button></div>}</div>}</div>)}
 </details>;
}

type CreditCandidate={externalCreditMemoId:string;externalVersion:string;externalCustomerId:string;transactionDate:string;currency:string|null;totalAmount:number;remainingCredit:number|null};
type CreditInspection={memo:CreditCandidate;invoice:{invoiceId:string;remainingCents:number}|null;externalInvoiceId:string|null;blockers:string[]};
type CreditObservationSnapshot={externalCreditMemoId:string;externalApplicationId:string;memo:{version:string;transactionDate:string;currency:string|null;totalAmount:number;remainingCredit:number|null};application:{version:string;totalAmount:number;linkCount:number;links:Array<{type:string;id:string;amount:number}>};candidateInvoiceId:string|null;local:{invoiceId:string;invoiceNumber:string;remainingCents:string;currency:string}|null;blockers:string[]};
type CreditObservationPreview={snapshot:CreditObservationSnapshot;evidenceDigest:string;observedAt:string};
type CreditObservationRow={id:string;sequence:number;snapshot:CreditObservationSnapshot;evidenceDigest:string;observedAt:string;reason:string;decision:string|null;decisionReason:string|null;decisionAt:string|null;dueAt:string|null;overdue:boolean;canWithdraw:boolean;canReview:boolean};
type CreditObservationRegister={rows:CreditObservationRow[];page:number;hasMore:boolean};
type CreditRegisterRow={id:string;externalCreditMemoId:string;externalApplicationId:string;amountCents:number;currency:string;transactionDate:string;status:string};
function CreditObservationFacts({snapshot,onOpenInvoice,onRefresh}:{snapshot:CreditObservationSnapshot;onOpenInvoice:(id:string,trigger:HTMLButtonElement,refresh:()=>void)=>void;onRefresh:()=>void}){
 return <div>
  <p>Credit memo {snapshot.externalCreditMemoId} · Version {snapshot.memo.version} · {money(snapshot.memo.currency,Math.round(snapshot.memo.totalAmount*100))} · {snapshot.memo.transactionDate}</p>
  <p>Application {snapshot.externalApplicationId} · Version {snapshot.application.version} · {snapshot.application.linkCount} observed links.</p>
  <p>Candidate invoice: {snapshot.candidateInvoiceId??"Unverified"} · {snapshot.local?<><button type="button" onClick={event=>onOpenInvoice(snapshot.local!.invoiceId,event.currentTarget,onRefresh)}>Local invoice {snapshot.local.invoiceNumber}</button> · Outstanding {money(snapshot.local.currency,Number(snapshot.local.remainingCents))}</>:"No local mapping"}</p>
  {snapshot.application.links.length>0&&<details><summary>Observed application links</summary>{snapshot.application.links.map((link,index)=><p key={index}>{link.type} {link.id} · {money(snapshot.memo.currency,Math.round(link.amount*100))}</p>)}{snapshot.application.linkCount>snapshot.application.links.length&&<p>Showing first {snapshot.application.links.length} links; full normalized source is digest-bound.</p>}</details>}
  <ul>{snapshot.blockers.map(blocker=><li key={blocker}>{blocker.replaceAll("_"," ")}</li>)}</ul>
 </div>;
}
function QuickBooksCreditPanel({connectionId,canManage,canReview,onOpenInvoice}:{connectionId:string;canManage:boolean;canReview:boolean;onOpenInvoice:(id:string,trigger:HTMLButtonElement,refresh:()=>void)=>void}){
 const endpoint="/api/platform/accounting/quickbooks/credits";
 const observationEndpoint="/api/platform/accounting/quickbooks/credit-observations";
 const [candidates,setCandidates]=useState<CreditCandidate[]>([]);
 const [next,setNext]=useState<number|null>(null);
 const [inspection,setInspection]=useState<CreditInspection|null>(null);
 const [memoId,setMemoId]=useState("");
 const [application,setApplication]=useState("");
 const [preview,setPreview]=useState<CreditObservationPreview|null>(null);
 const [recordReason,setRecordReason]=useState("");
 const [recordConfirmed,setRecordConfirmed]=useState(false);
 const recordSubmission=useRef<{key:string;id:string}|null>(null);
 const [register,setRegister]=useState<CreditObservationRegister|null>(null);
 const [view,setView]=useState<"pending"|"follow-up"|"all">("pending");
 const [selected,setSelected]=useState("");
 const [decision,setDecision]=useState<"ACKNOWLEDGED"|"FOLLOW_UP_REQUIRED"|"WITHDRAWN"|"">("");
 const [decisionReason,setDecisionReason]=useState("");
 const [dueAt,setDueAt]=useState("");
 const [decisionConfirmed,setDecisionConfirmed]=useState(false);
 const [rows,setRows]=useState<CreditRegisterRow[]|null>(null);
 const [truncated,setTruncated]=useState(false);
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState("");
 const lock=useRef(false);
 const idValid=(id:string)=>/^[0-9]{1,200}$/.test(id);
 function clearDecision(){setSelected("");setDecision("");setDecisionReason("");setDueAt("");setDecisionConfirmed(false);}
 function clearPreview(){setPreview(null);setRecordReason("");setRecordConfirmed(false);}
 async function request(path:string,input?:object){
  const response=await fetch(path,{method:input?"POST":"GET",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},...(input?{body:JSON.stringify(input)}:{})});
  const body=await response.json();if(!response.ok)throw new Error(body.error??"Request unavailable");return body;
 }
 async function loadRegister(nextView=view,page=1){
  const body=await request(observationEndpoint+"?"+new URLSearchParams({connectionId,view:nextView,page:String(page)}));
  setRegister(body.data);
 }
 async function run(action:"DISCOVER"|"INSPECT"|"PREVIEW"|"RECORD"|"REGISTER"|"DECIDE"|"APPROVALS",target?:string,position=1,nextView=view,followUp?:CreditObservationSnapshot){
  if(lock.current||(["DISCOVER","INSPECT","PREVIEW","RECORD"].includes(action)&&!canManage)||action==="DECIDE"&&!canReview)return;
  const previewMemo=followUp?.externalCreditMemoId??memoId,previewApplication=followUp?.externalApplicationId??application;
  if(action==="PREVIEW"&&(!idValid(previewMemo)||!idValid(previewApplication)))return;
  if(action==="RECORD"&&(!preview||!recordReason.trim()||!recordConfirmed))return;
  const chosen=register?.rows.find(row=>row.id===selected);
  if(action==="DECIDE"&&(!chosen||!decision||!decisionReason.trim()||!decisionConfirmed||decision==="FOLLOW_UP_REQUIRED"&&!dueAt||decision==="ACKNOWLEDGED"&&!canManage))return;
  lock.current=true;setBusy(true);setNotice("");
  try{
   if(action==="DISCOVER"){setCandidates([]);const body=await request(endpoint,{action,connectionId,startPosition:position});setCandidates(body.data);setNext(body.nextPosition);if(!body.data.length)setNotice("No credit memos found.");}
   if(action==="INSPECT"){setMemoId(target??memoId);setApplication("");clearPreview();setInspection(null);const body=await request(endpoint,{action,connectionId,externalCreditMemoId:target??memoId});setInspection(body.data);}
   if(action==="PREVIEW"){clearPreview();if(followUp){setMemoId(previewMemo);setApplication(previewApplication);setInspection(null);}const body=await request(observationEndpoint,{action,connectionId,externalCreditMemoId:previewMemo,externalApplicationId:previewApplication});setPreview(body.data);}
   if(action==="RECORD"&&preview){
    const body={action,connectionId,externalCreditMemoId:preview.snapshot.externalCreditMemoId,externalApplicationId:preview.snapshot.externalApplicationId,expectedDigest:preview.evidenceDigest,reason:recordReason.trim(),confirmed:true};
    const key=JSON.stringify(body);
    if(recordSubmission.current?.key!==key)recordSubmission.current={key,id:crypto.randomUUID()};
    await request(observationEndpoint,{...body,submissionId:recordSubmission.current.id});
    clearPreview();recordSubmission.current=null;setView("pending");await loadRegister("pending");setNotice("Credit observation saved for independent review. No approval or ledger posting.");
   }
   if(action==="REGISTER"){clearDecision();await loadRegister(nextView,position);setView(nextView);}
   if(action==="DECIDE"&&chosen){
    await request(observationEndpoint,{action,connectionId,observationId:chosen.id,expectedDigest:chosen.evidenceDigest,decision,reason:decisionReason.trim(),dueAt:decision==="FOLLOW_UP_REQUIRED"?dueAt:null,confirmed:true});
    clearDecision();await loadRegister(view,register?.page??1);setNotice("Review decision recorded. Provider validation and posting remain disabled.");
   }
   if(action==="APPROVALS"){const body=await request(endpoint+"?"+new URLSearchParams({connectionId}));setRows(body.data);setTruncated(body.truncated===true);}
  }catch(error){setNotice(error instanceof Error?error.message:"Credit reconciliation information unavailable. Refresh before retrying.");}
  finally{lock.current=false;setBusy(false);}
 }
 const refresh=()=>void run("REGISTER",undefined,register?.page??1);
 return <details onToggle={event=>{if(event.currentTarget.open&&!register&&!lock.current)refresh();}}><summary>QuickBooks credit reconciliation</summary>
 <p>Inspect and document sandbox credit application evidence. Neither observations nor review decisions authorize credit approval or posting.</p>
 {notice&&<p role="status">{notice}</p>}
 {canManage&&<div>
  <button type="button" disabled={busy} onClick={()=>void run("DISCOVER")}>Discover credit memos</button>
  {next!==null&&<button type="button" disabled={busy} onClick={()=>void run("DISCOVER",undefined,next)}>Next credit memo page</button>}
  {candidates.map(c=><div key={c.externalCreditMemoId}><p>Credit memo {c.externalCreditMemoId} · {c.transactionDate} · {money(c.currency,Math.round(c.totalAmount*100))}</p><button type="button" disabled={busy} onClick={()=>void run("INSPECT",c.externalCreditMemoId)}>Inspect credit memo</button></div>)}
  <label>Credit memo ID <input value={memoId} maxLength={200} disabled={busy} onChange={e=>{setMemoId(e.target.value);setInspection(null);clearPreview();}}/></label>
  <button type="button" disabled={busy||!idValid(memoId)} onClick={()=>void run("INSPECT")}>Inspect memo</button>
  {inspection&&<div><p>Remaining credit: {money(inspection.memo.currency,inspection.memo.remainingCredit===null?null:Math.round(inspection.memo.remainingCredit*100))}</p><p>{inspection.blockers.map(b=>b.replaceAll("_"," ")).join(" · ")}</p></div>}
  <label>Application payment ID <input value={application} maxLength={200} disabled={busy} onChange={e=>{setApplication(e.target.value);clearPreview();}}/></label>
  <button type="button" disabled={busy||!idValid(memoId)||!idValid(application)} onClick={()=>void run("PREVIEW")}>Inspect application evidence</button>
  {preview&&<div><CreditObservationFacts snapshot={preview.snapshot} onOpenInvoice={onOpenInvoice} onRefresh={refresh}/>
   <label>Observation reason <textarea maxLength={1000} value={recordReason} disabled={busy} onChange={e=>{setRecordReason(e.target.value);setRecordConfirmed(false);}}/></label>
   <label><input type="checkbox" checked={recordConfirmed} disabled={busy} onChange={e=>setRecordConfirmed(e.target.checked)}/> Record this inspection only; no approval or posting.</label>
   <button type="button" disabled={busy||!recordReason.trim()||!recordConfirmed} onClick={()=>void run("RECORD")}>Record observation for review</button>
   <button type="button" disabled={busy} onClick={clearPreview}>Close inspection</button>
  </div>}
 </div>}
 <h4>Credit observation worklist</h4>
 <label>View <select value={view} disabled={busy} onChange={e=>void run("REGISTER",undefined,1,e.target.value as typeof view)}><option value="pending">Awaiting independent review</option><option value="follow-up">Follow-up required</option><option value="all">All observations</option></select></label>
 <button type="button" disabled={busy} onClick={refresh}>Refresh observations</button>
 {register&&<>
  {!register.rows.length&&<p>No observations in this view.</p>}
  {register.rows.map(row=><details key={row.id}><summary>Credit {row.snapshot.externalCreditMemoId} · Revision {row.sequence} · {row.decision?.replaceAll("_"," ")??"AWAITING REVIEW"}{row.dueAt?" · Due "+row.dueAt:""}{row.overdue?" · Overdue":""}</summary>
   <CreditObservationFacts snapshot={row.snapshot} onOpenInvoice={onOpenInvoice} onRefresh={refresh}/>
   <p>Observed {new Date(row.observedAt).toLocaleString()} · {row.reason}</p>
   {row.decisionReason&&<p>Decision: {row.decisionReason}</p>}
   {canManage&&row.decision==="FOLLOW_UP_REQUIRED"&&<button type="button" disabled={busy} onClick={()=>void run("PREVIEW",undefined,1,view,row.snapshot)}>Inspect follow-up evidence</button>}
   {canReview&&(row.canReview||row.canWithdraw)&&<div>
    <button type="button" disabled={busy} onClick={()=>{clearDecision();setSelected(row.id);setDecision(row.canWithdraw?"WITHDRAWN":"");}}>{row.canWithdraw?"Withdraw observation":"Review observation"}</button>
    {selected===row.id&&<fieldset disabled={busy}>
     {row.canReview&&<label>Decision <select value={decision} onChange={e=>{setDecision(e.target.value as typeof decision);setDecisionConfirmed(false);}}><option value="">Select decision</option>{canManage&&<option value="ACKNOWLEDGED">Acknowledge independently re-observed evidence</option>}<option value="FOLLOW_UP_REQUIRED">Return for follow-up</option></select></label>}
     {decision==="FOLLOW_UP_REQUIRED"&&<label>Follow-up deadline (UTC) <input type="date" value={dueAt} onChange={e=>{setDueAt(e.target.value);setDecisionConfirmed(false);}}/></label>}
     <label>Decision reason <textarea value={decisionReason} maxLength={1000} onChange={e=>{setDecisionReason(e.target.value);setDecisionConfirmed(false);}}/></label>
     <label><input type="checkbox" checked={decisionConfirmed} onChange={e=>setDecisionConfirmed(e.target.checked)}/> Confirm inspection-only decision.</label>
     <button type="button" disabled={!decision||!decisionReason.trim()||!decisionConfirmed||decision==="FOLLOW_UP_REQUIRED"&&!dueAt} onClick={()=>void run("DECIDE")}>Record decision</button>
     <button type="button" onClick={clearDecision}>Cancel</button>
    </fieldset>}
   </div>}
  </details>)}
  <p>Page {register.page}</p><button type="button" disabled={busy||register.page<=1} onClick={()=>void run("REGISTER",undefined,register.page-1)}>Previous</button><button type="button" disabled={busy||!register.hasMore} onClick={()=>void run("REGISTER",undefined,register.page+1)}>Next</button>
 </>}
 <details><summary>Historical credit approval register</summary><button type="button" disabled={busy} onClick={()=>void run("APPROVALS")}>Refresh historical approvals</button>
 {truncated&&<p>Showing latest 500 approvals.</p>}{rows?.length===0&&<p>No credit approvals recorded.</p>}
 {rows?.map(r=><div key={r.id}><strong>Credit memo {r.externalCreditMemoId} · {r.status}</strong><p>{money(r.currency,r.amountCents)} · {r.transactionDate} · Application {r.externalApplicationId}</p></div>)}</details>
 </details>;
}

type AccountingOperationJob={id:string;operation:string;sourceKey:string;status:string;attemptCount:number;nextAttemptAt:string;leaseExpiresAt:string|null;updatedAt:string;lastErrorCode:string|null;expired:boolean;hasOutstandingIntent:boolean;retryPolicy:{firstAttemptCandidate:boolean;retryEnabled:boolean;blockers:string[];requiresReconciliation:boolean}};
type AccountingReview = {
  id: string; jobId: string; externalInvoiceId: string; externalVersion: string; reviewedByIdentityId: string;
  reviewedByMembershipId: string; reviewReason: string; verifiedAt: string; reviewedAt: string; decision: string;
  authorizationId: string | null; intentRecordedAt: string | null; intentWithdrawnAt: string | null;
  intentWithdrawnByIdentityId: string | null; intentWithdrawalReason: string | null;
};
type AccountingOperations={events:AccountingEvent[];nextEventCursor:AccountingEventCursor|null;reviews:AccountingReview[];reviewsTruncated:boolean;connection:{id:string;status:string;accessExpiresAt:string|null;refreshExpiresAt:string|null};counts:Array<{operation:string;status:string;count:number;expiredCount:number}>;jobs:AccountingOperationJob[];truncated:boolean;observedAt:string};
function QuickBooksOperationsPanel({connectionId,canManage,canWithdrawIntent}:{
  connectionId: string; canManage: boolean; canWithdrawIntent: boolean;
}){
 const endpoint="/api/platform/accounting/quickbooks/operations";
 const [snapshot,setSnapshot]=useState<AccountingOperations|null>(null);
 const [auditPage, setAuditPage] = useState<{ events: AccountingEvent[]; nextCursor: AccountingEventCursor | null } | null>(null);
 const [withdrawalReviewId, setWithdrawalReviewId] = useState<string | null>(null);
 const [withdrawalReason, setWithdrawalReason] = useState("");
 const [auditError, setAuditError] = useState("");
 const [selected,setSelected]=useState("");
 const [reason,setReason]=useState("");
 const [confirmed,setConfirmed]=useState(false);
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState("");
 const lock=useRef(false);
 const [outcome,setOutcome]=useState<{id:string;operation:string;requestId:string;attemptCount:number;mappedId:string|null;candidates:Array<{id:string;label:string}>;truncated:boolean;observedAt:string;limitations:string[]}|null>(null);
 const [verification,setVerification]=useState<{id:string;externalInvoiceId:string;externalVersion:string;documentNumber:string;amount:number;balance:number|null;blockers:string[];fieldsMatch:boolean;verifiedAt:string}|null>(null);
 const [reviewReason,setReviewReason]=useState("");
 const [reviewConfirmed,setReviewConfirmed]=useState(false);
 const [reviewSubmitted,setReviewSubmitted]=useState(false);
 function resetReview(){setReviewReason("");setReviewConfirmed(false);setReviewSubmitted(false);}
 const [eligibility,setEligibility]=useState<{id:string;reviewId:string;externalInvoiceId:string;externalVersion:string;verifiedAt:string;matchingEvidence:boolean;localSnapshotEligible:boolean;blockers:string[];retryBlockers:string[]}|null>(null);
 const [intentReason,setIntentReason]=useState("");
 const [intentConfirmed,setIntentConfirmed]=useState(false);
 const [intentSubmitted,setIntentSubmitted]=useState(false);
 function clearSelection(){setIntentReason("");setIntentConfirmed(false);setIntentSubmitted(false);setEligibility(null);resetReview();setSelected("");setReason("");setConfirmed(false);setOutcome(null);setVerification(null);}
 async function load(){
 setSnapshot(null);setAuditPage(null);setAuditError("");setWithdrawalReviewId(null);setWithdrawalReason("");clearSelection();
 const response=await fetch(endpoint+"?"+new URLSearchParams({connectionId}),{credentials:"same-origin",cache:"no-store"});
 const body=await response.json();if(!response.ok||!body.data)throw new Error("Unavailable");setSnapshot(body.data);
 }
 async function refresh(){
 if(lock.current)return;lock.current=true;setBusy(true);setNotice("");
 try{await load();}catch{setNotice("Synchronization register unavailable.");}
 finally{lock.current=false;setBusy(false);}
 }
 const auditEvents = auditPage?.events ?? snapshot?.events ?? [];
 const auditCursor = auditPage ? auditPage.nextCursor : snapshot?.nextEventCursor;
 async function olderAuditEvents() {
   if (lock.current || !auditCursor) return;
   lock.current = true;
   setBusy(true);
   setAuditError("");
   try {
     const query = new URLSearchParams({ connectionId, before: auditCursor.occurredAt, beforeId: auditCursor.id });
     const response = await fetch(endpoint + "?" + query, { credentials: "same-origin", cache: "no-store" });
     if (!response.ok) throw new Error("Audit history unavailable");
     const { data } = await response.json();
     setAuditPage(data);
   } catch {
     setAuditError("Unable to load older accounting events. Try again.");
   } finally {
     lock.current = false;
     setBusy(false);
   }
 }
 async function recover(){
 if(lock.current||!canManage||!confirmed||!reason.trim()||!snapshot?.jobs.some(j=>j.id===selected&&j.expired&&j.status==="PROCESSING"))return;
 lock.current=true;setBusy(true);setNotice("");
 const input={action:"RECOVER_EXPIRED",connectionId,jobId:selected,reason:reason.trim(),confirmed:true};
 clearSelection();setSnapshot(null);
 try{
 const response=await fetch(endpoint,{method:"PATCH",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(input)});
 const body=await response.json();
 setNotice(response.ok&&body.data?.status==="REVIEW_REQUIRED"?"Job moved to review required. No external transaction was retried.":"Recovery not confirmed. Review refreshed status before taking further action.");
 }catch{setNotice("Recovery outcome unconfirmed. Review refreshed status before taking further action.");}
 try{await load();}catch{setNotice(n=>n+" Register refresh unavailable.");}
 finally{lock.current=false;setBusy(false);}
 }
 async function inspectOutcome(jobId:string){
 if(lock.current||!canManage||!snapshot?.jobs.some(j=>j.id===jobId&&j.status==="REVIEW_REQUIRED"&&["CUSTOMER_EXPORT","INVOICE_EXPORT"].includes(j.operation)))return;
 lock.current=true;setBusy(true);setNotice("");clearSelection();
 try{
 const response=await fetch(endpoint,{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"INSPECT_OUTCOME",connectionId,jobId})});
 const body=await response.json();if(!response.ok||body.data?.id!==jobId)throw new Error("Unavailable");
 setOutcome(body.data);
 }catch{setNotice("External outcome inspection unavailable. Job remains subject to review.");}
 finally{lock.current=false;setBusy(false);}
 }
 async function verifyCandidate(externalInvoiceId:string){
 if(lock.current||!canManage||outcome?.operation!=="INVOICE_EXPORT"||!outcome.candidates.some(c=>c.id===externalInvoiceId))return;
 const jobId=outcome.id;
 lock.current=true;setBusy(true);setNotice("");setVerification(null);resetReview();
 try{
 const response=await fetch(endpoint,{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"VERIFY_INVOICE",connectionId,jobId,externalInvoiceId})});
 const body=await response.json();if(!response.ok||body.data?.id!==jobId||body.data?.externalInvoiceId!==externalInvoiceId)throw new Error("Unavailable");
 setVerification(body.data);
 }catch{setNotice("Invoice verification unavailable. No reconciliation authorized.");}
 finally{lock.current=false;setBusy(false);}
 }
 async function recordReview(){
 if(lock.current||!canManage||!verification?.fieldsMatch||!outcome||verification.id!==outcome.id||!reviewConfirmed||!reviewReason.trim()||reviewSubmitted)return;
 lock.current=true;setBusy(true);setNotice("");setReviewSubmitted(true);
 try{
 const response=await fetch(endpoint,{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"RECORD_REVIEW",connectionId,jobId:verification.id,externalInvoiceId:verification.externalInvoiceId,expectedVersion:verification.externalVersion,reason:reviewReason.trim(),confirmed:true})});
 const body=await response.json();
 if (response.status === 409) {
   setVerification(null);
   setNotice("Invoice evidence changed. Verify the candidate again before recording a review.");
 } else {
   setNotice(response.ok&&body.data?.decision==="MATCH_RECORDED_NO_ADOPTION"?"Matching evidence recorded. Job remains review required; no invoice adopted.":"Review recording not confirmed. Check audit history before another submission.");
 }
 }catch{setNotice("Review recording outcome unconfirmed. Check audit history before another submission.");}
 finally{setReviewConfirmed(false);setBusy(false);lock.current=false;}
 }
 async function inspectEligibility(jobId:string,reviewId:string){
 if(lock.current||!canManage||!snapshot?.reviews.some(r=>r.id===reviewId&&r.jobId===jobId))return;
 lock.current=true;setBusy(true);setNotice("");clearSelection();
 try{
 const response=await fetch(endpoint,{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"INSPECT_ELIGIBILITY",connectionId,jobId,reviewId})});
 const body=await response.json();
 if(!response.ok||body.data?.id!==jobId||body.data?.reviewId!==reviewId)throw new Error("Unavailable");
 setEligibility(body.data);
 }catch{setNotice("Recovery eligibility unavailable. Adoption and retry remain disabled.");}
 finally{lock.current=false;setBusy(false);}
 }
 async function recordIntent(){
 if(lock.current||!canManage||!eligibility?.matchingEvidence||!eligibility.localSnapshotEligible||!intentConfirmed||!intentReason.trim()||intentSubmitted)return;
 lock.current=true;setBusy(true);setIntentSubmitted(true);setNotice("");
 try{
 const response=await fetch(endpoint,{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"RECORD_ADOPTION_INTENT",connectionId,jobId:eligibility.id,reviewId:eligibility.reviewId,reason:intentReason.trim(),confirmed:true})});
 const body=await response.json();
 if (response.ok && body.data?.decision === "ADOPTION_INTENT_EXECUTION_DISABLED") {
   setNotice("Adoption intent recorded.");
   try { await load(); } catch { setNotice("Adoption intent recorded. Refresh recovery history to view the record."); }
 } else {
   setNotice(body.error ?? "Intent not confirmed. Refresh recovery history before another submission.");
 }
 }catch{setNotice("Intent outcome unconfirmed. Refresh audit history before another submission.");}
 finally{setIntentConfirmed(false);setBusy(false);lock.current=false;}
 }
 async function withdrawIntent(review: AccountingReview) {
   if (lock.current || !canWithdrawIntent || !review.authorizationId || review.intentWithdrawnAt || !withdrawalReason.trim()) return;
   lock.current = true;
   setBusy(true);
   setNotice("");
   try {
     const response = await fetch(endpoint, {
       method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json" },
       body: JSON.stringify({
         action: "WITHDRAW_ADOPTION_INTENT", connectionId, jobId: review.jobId, reviewId: review.id,
         authorizationId: review.authorizationId, reason: withdrawalReason.trim(), confirmed: true,
       }),
     });
     const body = await response.json();
     if (!response.ok || body.data?.id !== review.authorizationId || !body.data?.withdrawnAt) {
       setNotice(body.error ?? "Withdrawal could not be confirmed. Refresh recovery history.");
       return;
     }
     setNotice("Adoption intent withdrawn.");
     try { await load(); } catch { setNotice("Adoption intent withdrawn. Refresh recovery history to view the record."); }
   } catch {
     setNotice("Withdrawal could not be confirmed. Refresh recovery history.");
   } finally {
     lock.current = false;
     setBusy(false);
   }
 }
 const counts=snapshot?.counts??[];
 const chosen=snapshot?.jobs.find(j=>j.id===selected);
 return <details><summary>QuickBooks synchronization monitoring and recovery</summary>
 <p>Stored credential status and local synchronization jobs. Live provider availability is not verified here.</p>
 <button type="button" disabled={busy} onClick={()=>void refresh()}>Refresh synchronization dashboard</button>
 {notice&&<p role="status">{notice}</p>}
 {snapshot&&<div>
 <p>Connection: {snapshot.connection.status} · Observed {snapshot.observedAt}</p>
 <p>Access expiry: {snapshot.connection.accessExpiresAt??"Unavailable"} · Refresh expiry: {snapshot.connection.refreshExpiresAt??"Unavailable"}</p>
 <p>Total jobs: {counts.reduce((n,c)=>n+c.count,0)} · Review required: {counts.filter(c=>c.status==="REVIEW_REQUIRED").reduce((n,c)=>n+c.count,0)} · Failed: {counts.filter(c=>c.status==="FAILED").reduce((n,c)=>n+c.count,0)} · Expired: {counts.reduce((n,c)=>n+c.expiredCount,0)}</p>
 {counts.map(c=><p key={c.operation+":"+c.status}>{c.operation} · {c.status}: {c.count}</p>)}
 {snapshot.truncated&&<p>Showing the 500 highest-priority jobs.</p>}
 {snapshot.jobs.length===0&&<p>No synchronization jobs recorded.</p>}
 {snapshot.jobs.map(j=><div key={j.id}><strong>{j.operation} · {j.status}{j.expired?" · Expired lease":""}</strong>
 <p>Job {j.id} · Source {j.sourceKey} · Attempts {j.attemptCount} · Updated {j.updatedAt}</p>
 <p>Lease {j.leaseExpiresAt??"None"} · Next attempt {j.nextAttemptAt} · Error {j.lastErrorCode??"None"}</p>
 {j.hasOutstandingIntent&&<p>Withdraw the outstanding adoption intent in invoice reconciliation review history before recording another.</p>}
 <details><summary>Execution and retry policy</summary><p>{j.retryPolicy.firstAttemptCandidate?"First-attempt candidate only; execution requires separate preflight.":j.retryPolicy.requiresReconciliation?"Reconciliation required before any further attempt.":"Not eligible for first attempt."}</p><p>Retry execution disabled.</p>{j.retryPolicy.blockers.map(b=><p key={b}>{b}</p>)}</details>
 {canManage&&j.expired&&j.status==="PROCESSING"&&<button type="button" disabled={busy} onClick={()=>{clearSelection();setSelected(j.id);}}>Review expired job</button>}
 {canManage&&j.status==="REVIEW_REQUIRED"&&["CUSTOMER_EXPORT","INVOICE_EXPORT"].includes(j.operation)&&<button type="button" disabled={busy} onClick={()=>void inspectOutcome(j.id)}>Inspect external outcome</button>}</div>)}
 <details><summary>Connection accounting audit events</summary>
 <p>Newest events appear first.</p>
 {auditEvents.length===0&&<p>No connection-associated accounting events on this page.</p>}
 {auditEvents.map(e=><div key={e.id}>
   <strong>{e.action}</strong> · <time dateTime={e.occurredAt}>{new Date(e.occurredAt).toLocaleString()}</time>
   <p>Event {e.id} · {e.entityType} {e.entityId}</p>
   <p>Actor {e.platformIdentityId??"Unavailable"}{e.actorMembershipId&&` · Membership ${e.actorMembershipId}`}</p>
   {e.reason&&<p>Justification {e.reason}</p>}
 </div>)}
 {auditError&&<p role="alert">{auditError}</p>}
 {auditPage&&<button type="button" disabled={busy} onClick={()=>{setAuditPage(null);setAuditError("");}}>Newest events</button>}
 {auditCursor&&<button type="button" disabled={busy} onClick={()=>void olderAuditEvents()}>Older events</button>}
 </details>
 <details><summary>Invoice reconciliation review history</summary>
 {snapshot.reviewsTruncated&&<p>Showing latest 500 reviews.</p>}
 {snapshot.reviews.length===0&&<p>No invoice reconciliation reviews recorded.</p>}
 {snapshot.reviews.map(review => <div key={review.id}>
   <strong>{review.decision} · {review.reviewedAt}</strong>
   <p>Review {review.id} · Job {review.jobId}</p>
   <p>External invoice {review.externalInvoiceId} · Version {review.externalVersion} · Verified {review.verifiedAt}</p>
   <p>Reviewer {review.reviewedByIdentityId} · Membership {review.reviewedByMembershipId}</p>
   <p>Justification: {review.reviewReason}</p>
   {review.intentRecordedAt && <p>Adoption intent recorded {review.intentRecordedAt}</p>}
   {review.intentWithdrawnAt && <p>Withdrawn {review.intentWithdrawnAt} · Actor {review.intentWithdrawnByIdentityId} · {review.intentWithdrawalReason}</p>}
   {canManage && !review.authorizationId && snapshot.jobs.some(job => job.id === review.jobId && job.status === "REVIEW_REQUIRED" && !job.hasOutstandingIntent) &&
     <button type="button" disabled={busy} onClick={() => void inspectEligibility(review.jobId, review.id)}>Inspect recovery eligibility</button>}
   {canWithdrawIntent && review.authorizationId && !review.intentWithdrawnAt &&
     (withdrawalReviewId === review.id ? <form method="post" onSubmit={event => { event.preventDefault(); void withdrawIntent(review); }}>
       <label>Withdrawal reason <textarea required maxLength={1000} value={withdrawalReason}
         disabled={busy} onChange={event => setWithdrawalReason(event.target.value)} /></label>
       <button type="button" disabled={busy} onClick={() => { setWithdrawalReviewId(null); setWithdrawalReason(""); }}>Cancel</button>
       <button type="submit" disabled={busy || !withdrawalReason.trim()}>Confirm withdrawal</button>
     </form> : <button type="button" disabled={busy} onClick={() => { setWithdrawalReviewId(review.id); setWithdrawalReason(""); }}>
       Withdraw adoption intent
     </button>)}
 </div>)}
 </details>
 {canManage&&eligibility&&<div><strong>{eligibility.matchingEvidence?"Matching evidence confirmed":"Recovery evidence requires review"}</strong><p>Job {eligibility.id} · Review {eligibility.reviewId}</p><p>External invoice {eligibility.externalInvoiceId} · Version {eligibility.externalVersion} · Verified {eligibility.verifiedAt}</p><p>Transactional local preflight: {eligibility.localSnapshotEligible?"Passed at inspection":"Not eligible or not evaluated"}. This is not authorization to adopt an invoice.</p><p>Adoption blockers:</p>{eligibility.blockers.map(b=><p key={b}>{b}</p>)}<p>Retry blockers:</p>{eligibility.retryBlockers.map(b=><p key={b}>{b}</p>)}{eligibility.matchingEvidence&&eligibility.localSnapshotEligible&&<div><p>Record intent only. Execution remains disabled.</p><label>Authorization justification <textarea maxLength={1000} value={intentReason} disabled={busy||intentSubmitted} onChange={e=>{setIntentReason(e.target.value);setIntentConfirmed(false);}}/></label><label><input type="checkbox" checked={intentConfirmed} disabled={busy||intentSubmitted} onChange={e=>setIntentConfirmed(e.target.checked)}/> Confirm recording adoption intent only</label><button type="button" disabled={busy||intentSubmitted||!intentConfirmed||!intentReason.trim()} onClick={()=>void recordIntent()}>Record adoption intent</button></div>}<button type="button" disabled={busy} onClick={clearSelection}>Close eligibility inspection</button></div>}
 {canManage&&outcome&&<div><strong>External outcome inspection: {outcome.operation}</strong>
 <p>Job {outcome.id} · Request {outcome.requestId} · Attempts {outcome.attemptCount}</p>
 <p>Observed {outcome.observedAt} · Existing mapping {outcome.mappedId??"None"}</p>
 <p>Candidate records are not proof of successful creation. No candidates does not establish failure.</p>
 {outcome.truncated&&<p>Search results may be incomplete.</p>}
 {outcome.candidates.length===0&&<p>No candidates returned by this search.</p>}
 {outcome.candidates.map((c,i)=><div key={c.id+":"+i}><p>External ID {c.id} · {c.label}</p>{outcome.operation==="INVOICE_EXPORT"&&<button type="button" disabled={busy} onClick={()=>void verifyCandidate(c.id)}>Verify invoice candidate</button>}</div>)}
 {verification&&<div><strong>{verification.fieldsMatch?"Single candidate and invoice details verified":"Invoice evidence requires review"}</strong>
 <p>External invoice {verification.externalInvoiceId} · Document {verification.documentNumber} · Version {verification.externalVersion}</p>
 <p>Amount {verification.amount} · Outstanding {verification.balance??"Unverified"} · Verified {verification.verifiedAt}</p>
 {verification.blockers.map(b=><p key={b}>{b}</p>)}
 <p>Adoption and retry remain disabled. Matching evidence is retained for manual reconciliation.</p>
 {verification.fieldsMatch&&<div><label>Review justification <textarea value={reviewReason} maxLength={1000} disabled={busy||reviewSubmitted} onChange={e=>{setReviewReason(e.target.value);setReviewConfirmed(false);}}/></label><label><input type="checkbox" checked={reviewConfirmed} disabled={busy||reviewSubmitted} onChange={e=>setReviewConfirmed(e.target.checked)}/> Confirm recording matching evidence only</label><button type="button" disabled={busy||reviewSubmitted||!reviewConfirmed||!reviewReason.trim()} onClick={()=>void recordReview()}>Record reconciliation review</button></div>}</div>}
 {outcome.limitations.map(l=><p key={l}>{l}</p>)}
 <p>Mapping, retry and completion remain disabled.</p>
 <button type="button" disabled={busy} onClick={()=>{setOutcome(null);setVerification(null);}}>Close inspection</button></div>}
 {canManage&&chosen&&<div><strong>Recover expired job {chosen.id}</strong><p>This action moves the job to review required. It does not retry or resend a transaction.</p>
 <label>Recovery justification <textarea value={reason} maxLength={1000} disabled={busy} onChange={e=>{setReason(e.target.value);setConfirmed(false);}}/></label>
 <label><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> Confirm review-required transition</label>
 <button type="button" disabled={busy||!confirmed||!reason.trim()} onClick={()=>void recover()}>Move to review required</button>
 <button type="button" disabled={busy} onClick={clearSelection}>Cancel</button></div>}
 </div>}
 <p>Automatic retry and external outcome resolution are not available. Candidate inspection is read-only.</p>
 </details>;
}
