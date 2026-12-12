"use client";

import { useState } from "react";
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
  CONFLICT: "Multiple active subscriptions. Review the current contracts.",
  NONE: "Choose a plan in Subscriptions & entitlements",
};

export function PlatformCustomerOnboarding({ customerId, onOpenSubscriptions, actionsDisabled, onEditProfile, onProvision, onEnrollment, onActivate, activationLabel }: {
  customerId: string;
  onOpenSubscriptions?: () => void;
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

  async function loadProgress() {
    setLoading(true);
    setError(false);
    try {
      const response = await fetch(`/api/platform/customers/${encodeURIComponent(customerId)}/onboarding`, {
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Onboarding status unavailable");
      setProgress((await response.json()).data);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  return <details className="workspace-disclosure" onToggle={event => {
    if (event.currentTarget.open && !loading) void loadProgress();
  }}>
    <summary>Onboarding checklist</summary>
    <div className="workspace-disclosure-content">
    {loading && <p role="status">Loading onboarding status…</p>}
    {error && <p role="alert">Onboarding status could not be loaded.</p>}
    {!loading && !error && progress && <ol>
      <li><strong>Contract date</strong> · {progress.contractDateRecorded ? "Recorded" : "Enter the date in the commercial profile"} {!progress.contractDateRecorded&&onEditProfile&&<button type="button" disabled={actionsDisabled} onClick={onEditProfile}>Record contract date</button>}</li>
      <li><strong>Laboratory</strong> · {progress.laboratoryActive === null
        ? "Create or link a laboratory" : progress.laboratoryActive ? "Active" : "Linked, awaiting activation"} {progress.laboratoryActive===null&&onProvision&&<button type="button" disabled={actionsDisabled} onClick={onProvision}>Create laboratory</button>}</li>
      <li><strong>Administrator enrollment</strong> · {progress.administratorEnrollment
        ? enrollmentLabels[progress.administratorEnrollment] : "No invitation recorded"} {progress.administratorEnrollment!=="COMPLETED"&&onEnrollment&&<button type="button" disabled={actionsDisabled} onClick={onEnrollment}>Manage administrator enrollment</button>}</li>
      {progress.subscription && <li>
        <strong>Subscription</strong> · {subscriptionLabels[progress.subscription]}
        {progress.fullUserCapacity && <p>
          {progress.fullUserCapacity.occupied} occupied full-user {progress.fullUserCapacity.occupied === 1 ? "seat" : "seats"}
          {progress.fullUserCapacity.allowance === null
            ? " · contracted allowance unavailable"
            : ` · ${progress.fullUserCapacity.allowance} included`}
          {progress.fullUserCapacity.allowance !== null && progress.fullUserCapacity.occupied > progress.fullUserCapacity.allowance &&
            <strong> · Above allowance</strong>}
        </p>}
        {onOpenSubscriptions && <button type="button" disabled={actionsDisabled} onClick={onOpenSubscriptions}>Open customer subscriptions</button>}
      </li>}
      <li><strong>Customer status</strong> · {progress.customerStatus.replaceAll("_", " ").toLowerCase()} {progress.administratorEnrollment==="COMPLETED"&&onActivate&&<button type="button" disabled={actionsDisabled} onClick={onActivate}>{activationLabel}</button>}</li>
      <li><strong>Laboratory sign-in</strong> · {progress.laboratorySignInRecorded ? "Recorded" : "Awaiting first sign-in"}</li>
      {progress.billingContactsRecorded !== null && <li><strong>Billing contacts</strong> · {progress.billingContactsRecorded
        ? "Recorded" : "Add contacts in the customer Billing Center"}</li>}
      <li><strong>Sites and departments</strong> · {progress.laboratoryActive === null
        ? "Link a laboratory to see its setup" : `${progress.activeSites} active sites, ${progress.activeDepartments} active departments`}</li>
    </ol>}
    <button type="button" disabled={loading} onClick={() => void loadProgress()}>Refresh checklist</button>
    </div>
  </details>;
}
