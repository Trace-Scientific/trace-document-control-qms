import {createHash} from "node:crypto";
import { verifyFinancialExport,financialExportHeaders as receiptHeaders } from "@/lib/billing/client-financial-export-scope";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ClientBillingAccessDenied } from "@/lib/billing/client-authorization";
import { GET } from "./route";

const { scope, readSnapshot, audit } = vi.hoisted(() => ({
  scope: vi.fn(),
  readSnapshot: vi.fn(),
  audit: vi.fn(),
}));
vi.mock("@/lib/billing/client-authorization", () => ({
  withClientBillingScope: scope,
  ClientBillingAccessDenied: class extends Error {},
}));
vi.mock("@/lib/billing/client-subscription", () => ({ readClientSubscription: readSnapshot }));

const actor = { customerAccountId: "customer", organizationId: "organization", userId: "billing-user" };
const tx = { auditEvent: { create: audit } };
const observedAt = "2026-12-19T18:00:00.000Z";
const snapshot = {
  observedAt, availability: "CURRENT_CONTRACT",
  subscription: {
    planName: "Professional", status: "ACTIVE", includedFullUsers: 12, includedLimitedUsers: 0,
    storageAllowanceGb: 0, baseAmountCents: 45000, currency: "USD", cadence: "MONTHLY",
    renewalDate: new Date("2027-01-01T00:00:00Z"), renewalDateSource: "SUCCESSOR_CONTRACT",
    contractedModules: [{ key: "TRAINING", name: "Training" }],
    renewalContractAmbiguous: false,
    renewalContract: {
      planName: "Essential", status: "PENDING", startsAt: new Date("2027-01-01T00:00:00Z"),
      endsAt: new Date("2028-01-01T00:00:00Z"), cadence: "ANNUAL", currency: "USD", baseAmountCents: 500000,
      includedFullUsers: 10, includedLimitedUsers: 0, includedSites: 1, storageAllowanceGb: 5,
      contractedModules: [{ key: "DOCUMENTS", name: "Document control" }],
    },
  },
  usage: { occupiedFullUsers: 11, occupiedLimitedUsers: 0, activeSites: 1, activeDepartments: 3, siteCapacity: null, recordedStorageBytes: "500", unclassifiedUsers: 2 },
  effectiveModules: [{ key: "TRAINING", name: "Training", entitled: false, source: "OVERRIDE_DISABLE" }],
  amendments: [{
    effectiveAt: new Date("2027-02-01T00:00:00Z"), currentAllowance: 12, requestedAllowance: 15, currency: "USD",
    currentRecurringCents: 45000, revisedRecurringCents: 50000, cadence: "MONTHLY", cancelledAt: null, activatedAt: null,
  }],
};

beforeEach(() => {
  vi.resetAllMocks();
  scope.mockImplementation((_request, _permission, read) => read(tx, actor));
  readSnapshot.mockResolvedValue(snapshot);
});

function request(query = "") {
  return new NextRequest("http://localhost/api/billing/download?kind=subscription" + query);
}

describe("client subscription snapshot download", () => {
  it("uses billing read scope, records the export, and keeps allowance and access states distinct", async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(scope).toHaveBeenCalledWith(expect.any(NextRequest), "billing.read", expect.any(Function));
    expect(readSnapshot).toHaveBeenCalledWith(tx, actor);
    const verified=await verifyFinancialExport(response.clone(),"/api/billing/download?kind=subscription");
    const csv = await response.text();
    const sha256=createHash("sha256").update(csv).digest("hex");
    expect(audit).toHaveBeenCalledWith({ data: {
      organizationId: actor.organizationId, actorUserId: actor.userId, action: "BILLING_DOCUMENT_EXPORTED",
      entityType: "CustomerAccount", entityId: actor.customerAccountId,
      newHash:sha256,metadata: { kind: "subscription", format: "csv", observedAt,sha256,
        scopeSha256: response.headers.get(receiptHeaders.scope),exportRecordCount:verified.recordCount,
        exportByteCount:verified.blob.size,exportObservedAt:observedAt },
    } });
    expect(csv).toContain('"Limited-user seats","0","0"');
    expect(csv).toContain('"Laboratory sites","1",""');
    expect(csv).toContain('"Active laboratory departments","3",""');
    expect(csv).toContain('"TRAINING","Training","Yes","Disabled","OVERRIDE_DISABLE"');
    expect(csv).toContain('"Awaiting activation"');
    expect(csv).toContain('"Recorded renewal terms — future contract, not current access or charges"');
    expect(csv).toContain('"Contract base amount (cents)","45000","500000"');
    expect(csv).toContain('"Full-user seats","12","10"');
    expect(csv).toContain('"TRAINING","Training","Included","Outside plan"');
    expect(csv).toContain('"DOCUMENTS","Document control","Outside plan","Included"');
  });

  it("does not invent future contract terms for an account renewal date or ambiguous successor", async () => {
    readSnapshot.mockResolvedValue({ ...snapshot, subscription: {
      ...snapshot.subscription, renewalContract: null, renewalContractAmbiguous: true,
    } });
    const response = await GET(request());
    expect(response.status).toBe(200);
    const csv = await response.text();
    expect(csv).toContain("Multiple successor contracts require review");
    expect(csv).not.toContain("500000");
  });

  it.each([["print", "text/html"], ["pdf", "application/pdf"]])("supports %s", async (format, contentType) => {
    const response = await GET(request("&format=" + format));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain(contentType);
    expect(audit).toHaveBeenCalledOnce();
    if(format==="pdf")expect((await verifyFinancialExport(response.clone(),"/api/billing/download?kind=subscription&format=pdf")).filename).toBe("trace-qms-subscription-capacity.pdf");
    if(format==="print")expect(response.headers.get(receiptHeaders.content)).toBe(createHash("sha256").update(await response.text()).digest("hex"));
  });

  it("fails closed if the append-only audit receipt cannot be stored",async()=>{
    audit.mockRejectedValueOnce(Error("audit unavailable"));
    const response=await GET(request());
    expect(response.status).toBe(500);
    expect(response.headers.get(receiptHeaders.content)).toBeNull();
  });

  it("exports aggregate usage for accounts with no current contract", async () => {
    readSnapshot.mockResolvedValue({ ...snapshot, subscription: null, availability: "NO_CURRENT_CONTRACT" });
    const response = await GET(request());
    const csv = await response.text();
    expect(csv).toContain('"Contract availability","NO_CURRENT_CONTRACT"');
    expect(csv).toContain('"Full-user seats","11",""');
    expect(csv).not.toContain('"Plan","Professional"');
  });

  it("rejects supplied customer IDs and denies sessions without billing read access", async () => {
    expect((await GET(request("&customerAccountId=another-account"))).status).toBe(400);
    scope.mockRejectedValue(new ClientBillingAccessDenied());
    expect((await GET(request())).status).toBe(403);
    expect(readSnapshot).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });
});
