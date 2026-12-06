import { describe, expect, it } from "vitest";
import { calculateTraceQmsQuote, traceQmsDraftTerms, traceQmsPackageTerms, TRACE_QMS_PACKAGES, TRACE_QMS_PRICE_VERSION } from "./trace-qms-pricing";

describe("approved Trace QMS v1 quotation math", () => {
  it("prices approved packages", () => {
    expect(calculateTraceQmsQuote({ package: "essential", users: 10 }).monthlySubtotalCents).toBe(23900);
    expect(calculateTraceQmsQuote({ package: "professional", users: 25 }).monthlySubtotalCents).toBe(61500);
    expect(calculateTraceQmsQuote({ package: "enterprise", users: 50 }).monthlySubtotalCents).toBe(87200);
    expect(TRACE_QMS_PACKAGES.professional.setupCents).toBe(49900);
  });
  it.each([[10,900],[11,800],[25,800],[26,700],[50,700],[51,600],[100,600],[101,500],[250,500],[251,400],[500,400]])("uses correct whole-volume rate for %i users", (users, rate) => {
    expect(calculateTraceQmsQuote({ users }).userRateCents).toBe(rate);
  });
  it("computes annual prepay discount and extra site", () => {
    const quote=calculateTraceQmsQuote({users:10,additionalSites:1,annualPrepay:true});
    expect(quote.monthlySubtotalCents).toBe(33800);
    expect(quote.annualContractCents).toBe(365040);
    expect(quote.monthlyEquivalentCents).toBe(30420);
  });
  it("records the approved package schedule with the amount for the selected billing cadence", () => {
    expect(traceQmsPackageTerms("professional", "MONTHLY")).toMatchObject({
      baseAmountCents: 61500,
      includedFullUsers: 25,
      additionalUserRateCents: null,
      commercialMetadata: { traceQmsPricing: {
        priceVersion: TRACE_QMS_PRICE_VERSION, packageCode: "professional",
        moduleKeys: ["document_control", "personnel", "training", "competency", "quality_events"],
        setupCents: 49900, annualPrepayDiscountPercent: 10, additionalSiteRateCents: 9900,
      } },
    });
    expect(traceQmsPackageTerms("professional", "ANNUAL").baseAmountCents).toBe(664200);
  });
  it("rejects custom-quote range, duplicates and invalid counts", () => {
    expect(() => calculateTraceQmsQuote({users:501})).toThrow();
    expect(() => calculateTraceQmsQuote({users:0})).toThrow();
    expect(() => calculateTraceQmsQuote({users:10.5})).toThrow();
    expect(() => calculateTraceQmsQuote({users:10,modules:["training","training"]})).toThrow();
    expect(() => calculateTraceQmsQuote({users:10,additionalSites:-1})).toThrow();
  });

  it("records custom modules, the named-user tier, sites, and the annual billing amount", () => {
    expect(traceQmsDraftTerms({
      packageCode: "custom", billingCadence: "ANNUAL", users: 26, modules: ["training"], additionalSites: 1,
    })).toMatchObject({
      baseAmountCents: 538920, includedFullUsers: 26,
      commercialMetadata: { traceQmsPricing: {
        packageCode: "custom", moduleKeys: ["document_control", "training"], users: 26,
        userRateCents: 700, additionalSites: 1, setupCents: null,
      } },
    });
    expect(() => traceQmsDraftTerms({
      packageCode: "custom", billingCadence: "ANNUAL", users: 26, modules: [], additionalSites: 100000,
    })).toThrow("recurring price exceeds the plan limit");
  });
});
