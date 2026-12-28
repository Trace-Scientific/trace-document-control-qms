import { describe, expect, it } from "vitest";
import { financialCsv } from "@/lib/billing/financial-download";
import { describeReconciliation, reconciliationCsv, reconciliationInput, reconciliationReviewInput, reconciliationTotals } from "./quickbooks-local-reconciliation";

const connectionId = "00000000-0000-4000-8000-000000000001";
const invoiceId = "00000000-0000-4000-8000-000000000002";
const customerAccountId = "00000000-0000-4000-8000-000000000003";
const asOf = new Date("2026-12-27T00:00:00Z");
const row = (): Parameters<typeof describeReconciliation>[0] => ({
  id: invoiceId, customerAccountId, invoiceNumber: "45", customerCode: "=SYNTHETIC", status: "ISSUED", currency: "USD", amountCents: 50000,
  customerMapped: true, invoiceMapped: true, customerEvidence: { externalCustomerId: "private-customer" }, invoiceEvidence: { externalInvoiceId: "private-invoice" },
  payments: { net: "5500", mappedNet: "2200", unmappedCount: 1, reversedMappedCount: 1, evidence: ["private-payment"] },
  credits: { net: "1500", mappedNet: "1000", unmappedCount: 1, reversedMappedCount: 0, evidence: ["private-credit"] },
  invoiceJob: { status: "REVIEW_REQUIRED", expired: false, evidence: { requestId: "private-job" } }, customerJob: null, latestReview: null,
});

describe("local sandbox accounting reconciliation", () => {
  it("computes exact local versus mapped net values and keeps reversal and export flags distinct", () => {
    const result = describeReconciliation(row(), connectionId, asOf);
    expect(result).toMatchObject({ balanceCents: "43000", unmappedPaymentCents: "3300", unmappedCreditCents: "500",
      reviewState: "NOT_REVIEWED", flags: ["LOCAL_PAYMENT_UNMAPPED","LOCAL_CREDIT_UNMAPPED","MAPPED_PAYMENT_REVERSED_LOCALLY","INVOICE_EXPORT_NEEDS_REVIEW"] });
    expect(JSON.stringify(result)).not.toContain("private-");
  });
  it("identifies mapping gaps, suspicious success states and expired jobs without claiming errors", () => {
    const result = describeReconciliation({ ...row(), customerMapped: false, invoiceMapped: false, invoiceJob: {status:"SUCCEEDED",expired:false,evidence:[]},
      customerJob: {status:"PROCESSING",expired:true,evidence:[]} }, connectionId, asOf);
    expect(result.flags).toEqual(expect.arrayContaining(["CUSTOMER_MAPPING_MISSING","INVOICE_MAPPING_MISSING","CREDIT_WITHOUT_INVOICE_MAPPING",
      "INVOICE_EXPORT_SUCCESS_WITHOUT_MAPPING","CUSTOMER_EXPORT_NEEDS_REVIEW"]));
  });
  it("binds a review to exact facts, distinguishes overdue and stale observations, preserves flags", () => {
    const first = describeReconciliation(row(), connectionId, asOf);
    const raw = row();
    raw.latestReview = {id:invoiceId, sequence:1, snapshotHash:first.snapshotHash, disposition:"FOLLOW_UP",followUpAt:new Date("2026-12-28"),recordedAt:asOf};
    expect(describeReconciliation(raw, connectionId, asOf).reviewState).toBe("FOLLOW_UP");
    expect(describeReconciliation(raw, connectionId, new Date("2026-12-29")).reviewState).toBe("OVERDUE");
    raw.latestReview.disposition = "OBSERVED";
    expect(describeReconciliation(raw, connectionId, asOf)).toMatchObject({reviewState:"OBSERVED",flags:first.flags,snapshotHash:first.snapshotHash});
    raw.payments.evidence = ["different allocation, same sum"];
    expect(describeReconciliation(raw, connectionId, asOf).reviewState).toBe("STALE");
    expect(describeReconciliation(row(), invoiceId, asOf).snapshotHash).not.toBe(first.snapshotHash);
  });
  it("separates currencies and excludes voided invoice face value from totals", () => {
    const rows = [describeReconciliation(row(), connectionId, asOf),describeReconciliation({...row(),currency:"EUR",status:"VOIDED",
      payments:{net:"0",mappedNet:"0",unmappedCount:0,reversedMappedCount:0,evidence:[]},credits:{net:"0",mappedNet:"0",unmappedCount:0,reversedMappedCount:0,evidence:[]}},connectionId,asOf)];
    expect(rows[1].flags).toContain("NON_ISSUED_INVOICE_MAPPED");
    expect(reconciliationTotals(rows)).toEqual([expect.objectContaining({currency:"EUR",invoiceCents:"0",balanceCents:"0"}),expect.objectContaining({currency:"USD",invoiceCents:"50000",balanceCents:"43000"})]);
  });
  it("exports local values only with spreadsheet formula protection", () => {
    const result = describeReconciliation(row(), connectionId, asOf);
    const csv = financialCsv(reconciliationCsv({asOf:asOf.toISOString(),connectionId,view:"all",providerVerified:false,candidateCount:1,attentionCount:1,
      total:1,page:1,pageSize:50,totals:reconciliationTotals([result]),rows:[result]}));
    expect(csv).toContain('"\'=SYNTHETIC"');
    expect(csv).toContain('"43000"');
    expect(csv).not.toContain("private-");
    expect(csv).not.toContain(result.snapshotHash);
  });
  it("rejects unknown filters, invalid currencies, unbounded pages and inconsistent review dates", () => {
    expect(reconciliationInput.parse({connectionId})).toMatchObject({page:1,view:"attention"});
    for(const extra of [{currency:"usd"},{page:201},{providerEnvironment:"PRODUCTION"},{connectionId:"no"}])
      expect(reconciliationInput.safeParse({connectionId,...extra}).success).toBe(false);
    const input = { connectionId,invoiceId,snapshotHash:"a".repeat(64),expectedSequence:0,submissionKey:invoiceId,disposition:"FOLLOW_UP",followUpAt:null,reason:"Review" };
    expect(reconciliationReviewInput.safeParse(input).success).toBe(false);
    expect(reconciliationReviewInput.safeParse({...input,followUpAt:"2026-12-29T00:00:00Z"}).success).toBe(true);
    expect(reconciliationReviewInput.safeParse({...input,disposition:"OBSERVED",reason:" "}).success).toBe(false);
  });
});
