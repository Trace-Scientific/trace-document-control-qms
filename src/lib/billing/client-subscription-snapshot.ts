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
  if (amendments.length) {
    rows.push([], ["Recent approved seat amendments"],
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
