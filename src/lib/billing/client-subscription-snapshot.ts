import type { readClientSubscription } from "./client-subscription";

type Snapshot = Awaited<ReturnType<typeof readClientSubscription>>;

export function formatClientSubscriptionSnapshot(snapshot: Snapshot) {
  const { subscription, usage, effectiveModules, amendments, observedAt, availability } = snapshot;
  const rows: (string | number | Date | null)[][] = [
    ["Trace QMS", "Subscription and capacity snapshot"],
    ["Observed at (UTC)", observedAt],
    ["Contract availability", availability],
  ];
  if (subscription) {
    rows.push(
      ["Plan", subscription.planName],
      ["Contract status", subscription.status],
      ["Contract starts (UTC)", subscription.startsAt],
      ["Contract ends (UTC)", subscription.endsAt],
      ["Renewal date (UTC)", subscription.renewalDate],
      ["Renewal date source", subscription.renewalDateSource],
      ["Next scheduled billing (UTC)", subscription.nextScheduledBillingDate],
      ["Billing cadence", subscription.cadence],
      ["Currency", subscription.currency],
      ["Contract base amount (cents)", subscription.baseAmountCents],
    );
  }
  rows.push(
    [],
    ["Capacity", "In use", "Allowance"],
    ["Full-user seats", usage.occupiedFullUsers, subscription?.includedFullUsers ?? null],
    ["Limited-user seats", usage.occupiedLimitedUsers, subscription?.includedLimitedUsers ?? null],
    ["Laboratory sites", usage.activeSites, usage.siteCapacity],
    ["Active laboratory departments", usage.activeDepartments, null],
    ["Recorded file storage (bytes)", usage.recordedStorageBytes, null],
    ["Contract storage allowance (GB)", null, subscription?.storageAllowanceGb ?? null],
    ["Unclassified users occupying full-user seats", usage.unclassifiedUsers],
    [],
    ["Module key", "Module", "Included in contract", "Current access", "Access source"],
  );
  const contracted = new Map(subscription?.contractedModules.map(module => [module.key, module]));
  const effective = new Map(effectiveModules.map(module => [module.key, module]));
  const modules = new Map([...contracted, ...effective]);
  for (const [key, module] of modules) {
    const access = effective.get(key);
    rows.push([
      key, module.name, subscription ? contracted.has(key) ? "Yes" : "No" : null,
      access ? access.entitled ? "Enabled" : "Disabled" : "Unavailable", access?.source ?? null,
    ]);
  }
  if (subscription?.renewalContractAmbiguous) rows.push([], ["Renewal terms", "Multiple successor contracts require review"]);
  const upcoming = subscription?.renewalContract;
  if (upcoming && subscription) {
    rows.push([], ["Recorded renewal terms — future contract, not current access or charges"],
      ["Status", upcoming.status],
      ["Starts (UTC)", upcoming.startsAt], ["Ends (UTC)", upcoming.endsAt],
      ["Term", "Current", "Upcoming"],
      ["Plan", subscription.planName, upcoming.planName],
      ["Billing cadence", subscription.cadence, upcoming.cadence],
      ["Currency", subscription.currency, upcoming.currency],
      ["Contract base amount (cents)", subscription.baseAmountCents, upcoming.baseAmountCents],
      ["Full-user seats", subscription.includedFullUsers, upcoming.includedFullUsers],
      ["Limited-user seats", subscription.includedLimitedUsers, upcoming.includedLimitedUsers],
      ["Laboratory sites", subscription.includedSites, upcoming.includedSites],
      ["Storage allowance (GB)", subscription.storageAllowanceGb, upcoming.storageAllowanceGb],
      ["Upcoming plan inclusion does not guarantee future access"],
      ["Module key", "Module", "Current plan", "Upcoming plan"]);
    const nextModules = new Map(upcoming.contractedModules.map(module => [module.key, module]));
    for (const [key, module] of new Map([...contracted, ...nextModules])) {
      rows.push([key, module.name, contracted.has(key) ? "Included" : "Outside plan", nextModules.has(key) ? "Included" : "Outside plan"]);
    }
  }
  if (snapshot.amendmentSummary) rows.push([], ["Approved seat amendment totals", "All recorded", "Awaiting activation", "Activated", "Cancelled"],
    ["Count", snapshot.amendmentSummary.total, snapshot.amendmentSummary.pending, snapshot.amendmentSummary.activated, snapshot.amendmentSummary.cancelled]);
  if (amendments.length) {
    rows.push([], ["Recent approved seat amendments (up to 100; full history export available separately)"],
      ["Effective date (UTC)", "Previous full-user allowance", "Revised full-user allowance", "Currency",
        "Previous recurring amount (cents)", "Revised recurring amount (cents)", "Billing cadence", "Status",
        "Activated at (UTC)", "Cancelled at (UTC)"]);
    for (const amendment of amendments) {
      rows.push([
        amendment.effectiveAt, amendment.currentAllowance, amendment.requestedAllowance,
        amendment.currency, amendment.currentRecurringCents, amendment.revisedRecurringCents, amendment.cadence,
        amendment.cancelledAt ? "Cancelled" : amendment.activatedAt ? "Activated" : "Awaiting activation",
        amendment.activatedAt, amendment.cancelledAt,
      ]);
    }
  }
  return rows;
}
