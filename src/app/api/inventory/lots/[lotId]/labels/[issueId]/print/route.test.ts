import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import QRCode from "qrcode";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthorizationContext } from "@/lib/security/authorization";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({ authenticate: vi.fn(), find: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/security/authenticated-request", () => ({
  authenticateRequest: mocks.authenticate,
  AuthenticationRequiredError: class extends Error {},
}));
vi.mock("@/lib/db", () => ({ db: { $queryRaw: mocks.find, auditEvent: { create: mocks.audit } } }));

const organizationId = randomUUID();
const userId = randomUUID();
const lotId = randomUUID();
const issueId = randomUUID();
const authorization = (permission: string): AuthorizationContext => ({
  organizationId, userId, userState: "ACTIVE", grants: [{ permission, scopeType: "ORGANIZATION", scopeId: null }],
});
const issue = {
  id: issueId,
  issuedAt: new Date("2026-12-03T22:15:00Z"),
  labelPayload: {
    barcodeValue: "Synthetic A&B – 001",
    materialNumber: "MAT-001",
    materialName: 'Sample <script>alert("sample")</script>',
    lotNumber: "L-001",
    status: "RECEIVED",
    expirationDate: null,
  },
};
const request = (labelId: string = issueId) => GET(new NextRequest("https://qms.example.test/print"), {
  params: Promise.resolve({ lotId, issueId: labelId }),
});

describe("issued inventory label print view", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.authenticate.mockResolvedValue(authorization("inventory.manage"));
    mocks.find.mockResolvedValue([issue]);
  });

  it("requires Inventory management permission and validates the identifiers", async () => {
    mocks.authenticate.mockResolvedValueOnce(authorization("inventory.read"));
    expect((await request()).status).toBe(403);
    expect((await request("bad-id")).status).toBe(422);
    expect(mocks.find).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("prints the saved snapshot, escapes its text and audits access to the exact issuance", async () => {
    const response = await request();
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain("Lot L-001");
    expect(html).toContain("Synthetic A&amp;B – 001");
    expect(html).not.toContain('<script>alert("sample")</script>');
    expect(html).toContain("&lt;script&gt;alert(&quot;sample&quot;)&lt;/script&gt;");
    const encoded = html.match(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/)?.[1] ?? "";
    const expectedQr = await QRCode.toString([{ data: Buffer.from(issue.labelPayload.barcodeValue, "utf8"), mode: "byte" }], {
      type: "svg", margin: 4, errorCorrectionLevel: "M",
    });
    expect(Buffer.from(encoded, "base64").toString("utf8")).toBe(expectedQr);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-security-policy")).toContain("script-src 'sha256-");
    expect(mocks.find).toHaveBeenCalledWith(expect.any(Array), organizationId, lotId, issueId);
    expect(mocks.audit).toHaveBeenCalledWith({ data: {
      organizationId, actorUserId: userId, action: "INVENTORY_LABEL_PRINT_VIEW_OPENED",
      entityType: "MaterialLot", entityId: lotId, metadata: { labelIssueId: issueId },
    } });
  });

  it("withholds unavailable labels and printable content when audit recording fails", async () => {
    mocks.find.mockResolvedValueOnce([]);
    expect((await request()).status).toBe(404);
    expect(mocks.audit).not.toHaveBeenCalled();
    mocks.audit.mockRejectedValueOnce(new Error("Audit write failed"));
    const response = await request();
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("Synthetic A&B");
  });
});
