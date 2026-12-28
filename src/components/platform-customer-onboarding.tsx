"use client";

import { useEffect, useState } from "react";
import { nextOnboardingStep,onboardingLabels } from "@/lib/platform/customer-onboarding-readiness";
import type { CustomerOnboardingProgress } from "@/lib/platform/customer-accounts";

const enrollmentLabels = {
  PENDING: "Invitation awaiting acceptance",
  EXPIRED: "Invitation expired",
  COMPLETED: "Administrator enrolled",
  REVOKED: "Invitation revoked",
};

const subscriptionLabels = {
  ACTIVE: "Active",
  PENDING: "Awaiting activation or start date",
  SUSPENDED: "Suspended",
  CONFLICT: "Multiple effective subscriptions. Review the current contracts.",
  NONE: "Choose a plan in Subscriptions & entitlements",
};

export function PlatformCustomerOnboarding({ customerId, onOpenSubscriptions, onViewBillingContacts, actionsDisabled, onEditProfile, onProvision, onEnrollment, onActivate, activationLabel, initiallyOpen=false }: {
  customerId: string;
  initiallyOpen?: boolean;
  onOpenSubscriptions?: () => void;
  onViewBillingContacts?: () => void;
  actionsDisabled?: boolean;
  onEditProfile?: () => void;
  onProvision?: () => void;
  onEnrollment?: () => void;
  onActivate?: () => void;
  activationLabel?: string;
}) {
  const [progress, setProgress] = useState<CustomerOnboardingProgress | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  const [expanded, setExpanded] = useState(initiallyOpen);
  const [refreshVersion, setRefreshVersion] = useState(0);

  useEffect(() => {
    if (!expanded || actionsDisabled) return;
    const controller = new AbortController();
    async function loadProgress() {
      setLoading(true);
      setError(false);
      try {
        const response = await fetch(`/api/platform/customers/${encodeURIComponent(customerId)}/onboarding`, {
          cache: "no-store", signal: controller.signal,
        });
        if (!response.ok) throw new Error("Onboarding status unavailable");
        const payload = await response.json();
        if (!controller.signal.aborted) setProgress(payload.data);
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void loadProgress();
    return () => controller.abort();
  }, [customerId, expanded, actionsDisabled, refreshVersion]);

  return <details className="workspace-disclosure" open={expanded} onToggle={event => {
    setExpanded(event.currentTarget.open);
  }}>
    <summary>Onboarding checklist</summary>
    <div className="workspace-disclosure-content">
    {loading && !actionsDisabled && <p role="status">Loading onboarding status…</p>}
    {actionsDisabled&&!progress&&<p>Finish the open customer action to view the refreshed checklist.</p>}
    {error && <p role="alert">Onboarding status could not be loaded.</p>}
    {(!loading || actionsDisabled) && !error && progress && <>
      <p><strong>Recommended next action:</strong> {onboardingLabels[nextOnboardingStep(progress)]}</p>
      <ol>
      <li><strong>Contract date</strong> · {progress.contractDateRecorded ? "Recorded" : "Enter the date in the commercial profile"} {!progress.contractDateRecorded&&onEditProfile&&<button type="button" disabled={actionsDisabled} onClick={onEditProfile}>Record contract date</button>}</li>
      <li><strong>Laboratory</strong> · {progress.laboratoryActive === null
        ? "Create or link a laboratory" : progress.laboratoryActive ? "Active" : "Linked, awaiting activation"} {progress.laboratoryActive===null&&onProvision&&<button type="button" disabled={actionsDisabled} onClick={onProvision}>Create laboratory</button>}</li>
      <li><strong>Administrator enrollment</strong> · {progress.administratorEnrollment
        ? enrollmentLabels[progress.administratorEnrollment] : progress.laboratoryActive ? "Existing active laboratory; no platform invitation recorded" : "No invitation recorded"} {progress.activationAdministratorReady===false&&progress.administratorEnrollment==="COMPLETED"&&<strong> · No currently eligible enrolled administrator for activation</strong>} {progress.laboratoryActive===false&&progress.activationAdministratorReady===false&&onEnrollment&&<button type="button" disabled={actionsDisabled} onClick={onEnrollment}>Manage administrator enrollment</button>}</li>
      {progress.subscription && <li>
        <strong>Subscription</strong> · {subscriptionLabels[progress.subscription]}
        {([
          ["Full-user seats",progress.fullUserCapacity],["Limited-user seats",progress.limitedUserCapacity],["Laboratory sites",progress.siteCapacity],
        ] as const).map(([name,capacity])=>capacity&&<p key={name}>
          {name}: {capacity.occupied} occupied{capacity.allowance===null?" · contracted allowance unavailable":` of ${capacity.allowance} included`}
          {capacity.allowance!==null&&capacity.occupied>capacity.allowance&&<strong> · Above allowance</strong>}
        </p>)}
        {onOpenSubscriptions && <button type="button" disabled={actionsDisabled} onClick={onOpenSubscriptions}>Open customer subscriptions</button>}
      </li>}
      <li><strong>Customer status</strong> · {progress.customerStatus.replaceAll("_", " ").toLowerCase()} {(progress.customerStatus==="PROSPECT"||progress.laboratoryActive===true||progress.activationAdministratorReady===true)&&onActivate&&<button type="button" disabled={actionsDisabled} onClick={onActivate}>{activationLabel}</button>}</li>
      <li><strong>Laboratory sign-in</strong> · {progress.laboratorySignInRecorded ? "Recorded" : "Awaiting first sign-in"}</li>
      {progress.billingContactsRecorded !== null && <li><strong>Billing contacts</strong> · {progress.billingContactsRecorded
        ? "Recorded" : "Add contacts in the customer Billing Center"}
        {onViewBillingContacts && <button type="button" disabled={actionsDisabled} onClick={onViewBillingContacts}>View billing contacts</button>}
      </li>}
      <li><strong>Sites and departments</strong> · {progress.laboratoryActive === null
        ? "Link a laboratory to see its setup" : `${progress.activeSites} active sites, ${progress.activeDepartments} active departments`}</li>
    </ol></>}
    <button type="button" disabled={loading||actionsDisabled} onClick={() => setRefreshVersion(version => version + 1)}>Refresh checklist</button>
    </div>
  </details>;
}
