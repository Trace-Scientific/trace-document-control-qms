/** Trace QMS approved commercial price schedule v1.0 (2026-10-14).
 * Quotation-only calculations. Do not use this module to grant entitlements,
 * change existing contracts, activate plans, or charge customers.
 * Currency amounts are integer USD cents to avoid floating point rounding.
 */
export const TRACE_QMS_PRICE_VERSION = "2026-10-14-v1.0" as const;
const additionalSiteRateCents = 9900;
const annualPrepayDiscountPercent = 10;
export const TRACE_QMS_MODULES = {
  document_control: 14900,
  personnel: 4900,
  training: 6900,
  competency: 7900,
  quality_events: 6900,
  laboratory_operations: 7900,
  records: 3900,
  reporting_analytics: 3900,
} as const;
export type TraceQmsModule = keyof typeof TRACE_QMS_MODULES;
export type OptionalTraceQmsModule = Exclude<TraceQmsModule, "document_control">;
export const TRACE_QMS_OPTIONAL_MODULES = [
  "personnel", "training", "competency", "quality_events", "laboratory_operations", "records", "reporting_analytics",
] as const satisfies readonly OptionalTraceQmsModule[];
export const TRACE_QMS_USER_TIERS = [
  { max: 10, cents: 900 },
  { max: 25, cents: 800 },
  { max: 50, cents: 700 },
  { max: 100, cents: 600 },
  { max: 250, cents: 500 },
  { max: 500, cents: 400 },
] as const;
export const TRACE_QMS_PACKAGES = {
  essential: { users: 10, modules: [] as OptionalTraceQmsModule[], setupCents: 29900 },
  professional: { users: 25, modules: ["personnel", "training", "competency", "quality_events"] as OptionalTraceQmsModule[], setupCents: 49900 },
  enterprise: { users: 50, modules: ["personnel", "training", "competency", "quality_events", "laboratory_operations", "records", "reporting_analytics"] as OptionalTraceQmsModule[], setupCents: 99900 },
} as const;
export type TraceQmsPackage = keyof typeof TRACE_QMS_PACKAGES;
export type TraceQmsDraftPricing = { billingCadence: "MONTHLY" | "ANNUAL" } & (
  { packageCode: TraceQmsPackage } |
  { packageCode: "custom"; users: number; modules: readonly OptionalTraceQmsModule[]; additionalSites: number }
);
export interface TraceQmsQuoteInput {
  users: number;
  modules?: readonly OptionalTraceQmsModule[];
  additionalSites?: number;
  annualPrepay?: boolean;
  package?: TraceQmsPackage;
}
export interface TraceQmsQuote {
  priceVersion: typeof TRACE_QMS_PRICE_VERSION;
  users: number;
  modules: readonly OptionalTraceQmsModule[];
  userRateCents: number;
  coreCents: number;
  optionalModulesCents: number;
  usersCents: number;
  additionalSitesCents: number;
  monthlySubtotalCents: number;
  monthlyEquivalentCents: number;
  annualContractCents: number;
  setupCents: number | null;
  annualPrepay: boolean;
  packageDiscountCents: number;
}
export function calculateTraceQmsQuote(input: TraceQmsQuoteInput): TraceQmsQuote {
  if (!Number.isSafeInteger(input.users) || input.users < 1 || input.users > 500) {
    throw new RangeError("User count must be a whole number from 1 to 500; 501+ requires a custom quote.");
  }
  const additionalSites = input.additionalSites ?? 0;
  if (!Number.isSafeInteger(additionalSites) || additionalSites < 0) {
    throw new RangeError("Additional sites must be a nonnegative whole number.");
  }
  const pkg = input.package ? TRACE_QMS_PACKAGES[input.package] : undefined;
  if (input.package && !pkg) throw new RangeError("Unknown subscription package.");
  if (pkg && (input.users !== pkg.users || input.modules !== undefined)) {
    throw new RangeError("Package users and modules are fixed; use a custom quote for variations.");
  }
  const modules = pkg ? [...pkg.modules] : [...(input.modules ?? [])];
  if (new Set(modules).size !== modules.length || modules.some(m => !TRACE_QMS_OPTIONAL_MODULES.includes(m))) {
    throw new RangeError("Modules must be unique, valid optional modules.");
  }
  const tier = TRACE_QMS_USER_TIERS.find(t => input.users <= t.max);
  if (!tier) throw new RangeError("Enterprise quote required.");
  const optionalModulesCents = modules.reduce<number>((sum, module) => sum + TRACE_QMS_MODULES[module], 0);
  const usersCents = input.users * tier.cents;
  const additionalSitesCents = additionalSites * additionalSiteRateCents;
  const listSubtotalCents = TRACE_QMS_MODULES.document_control + optionalModulesCents + usersCents + additionalSitesCents;
  // Preserve the approved Enterprise bundle price ($872) without changing module list prices.
  const packageDiscountCents = input.package === "enterprise" ? 5000 : 0;
  const monthlySubtotalCents = listSubtotalCents - packageDiscountCents;
  const annualPrepay = input.annualPrepay === true;
  const annualContractCents = annualPrepay
    ? monthlySubtotalCents * 12 * (100 - annualPrepayDiscountPercent) / 100
    : monthlySubtotalCents * 12;
  return {
    priceVersion: TRACE_QMS_PRICE_VERSION,
    users: input.users,
    modules,
    userRateCents: tier.cents,
    coreCents: TRACE_QMS_MODULES.document_control,
    optionalModulesCents,
    usersCents,
    additionalSitesCents,
    monthlySubtotalCents,
    monthlyEquivalentCents: annualContractCents / 12,
    annualContractCents,
    setupCents: pkg ? pkg.setupCents : null,
    annualPrepay,
    packageDiscountCents,
  };
}

export function traceQmsPackageTerms(packageCode: TraceQmsPackage, billingCadence: "MONTHLY" | "ANNUAL") {
  return traceQmsDraftTerms({ packageCode, billingCadence });
}

export function traceQmsDraftTerms(input: TraceQmsDraftPricing) {
  const { packageCode, billingCadence } = input;
  const configuration = input.packageCode === "custom"
    ? { users: input.users, modules: input.modules, additionalSites: input.additionalSites }
    : { package: input.packageCode, users: TRACE_QMS_PACKAGES[input.packageCode].users, additionalSites: 0 };
  const quote = calculateTraceQmsQuote({
    ...configuration,
    annualPrepay: billingCadence === "ANNUAL",
  });
  const baseAmountCents = billingCadence === "ANNUAL" ? quote.annualContractCents : quote.monthlySubtotalCents;
  if (!Number.isSafeInteger(baseAmountCents) || baseAmountCents > 2_147_483_647) {
    throw new RangeError("The recurring price exceeds the plan limit. Reduce the additional-site count.");
  }
  return {
    billingCadence,
    currency: "USD",
    baseAmountCents,
    includedFullUsers: quote.users,
    additionalUserRateCents: null,
    storageAllowanceGb: null,
    commercialMetadata: {
      traceQmsPricing: {
        priceVersion: quote.priceVersion,
        packageCode,
        moduleKeys: ["document_control", ...quote.modules],
        users: quote.users,
        additionalSites: configuration.additionalSites,
        userRateCents: quote.userRateCents,
        moduleRateCents: TRACE_QMS_MODULES,
        namedUserTiers: TRACE_QMS_USER_TIERS,
        additionalSiteRateCents,
        annualPrepayDiscountPercent,
        setupCents: quote.setupCents,
        packageDiscountCents: quote.packageDiscountCents,
      },
    },
  };
}
