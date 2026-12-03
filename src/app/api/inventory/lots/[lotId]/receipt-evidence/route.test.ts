import { createHash, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthorizationContext } from "@/lib/security/authorization";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(), find: vi.fn(), get: vi.fn(), audit: vi.fn(),
}));
vi.mock("@/lib/security/authenticated-request", () => ({
  authenticateRequest: mocks.authenticate,
  AuthenticationRequiredError: class extends Error {},
}));
vi.mock("@/lib/inventory/receipt-evidence-download", () => ({ findReceiptEvidenceFile: mocks.find }));
vi.mock("@/lib/storage/s3", () => ({ PrivateObjectStorage: class { get = mocks.get; } }));
vi.mock("@/lib/db", () => ({ db: { auditEvent: { create: mocks.audit } } }));

const organizationId = randomUUID();
const userId = randomUUID();
const lotId = randomUUID();
const fileId = randomUUID();
const bytes = Buffer.from("Synthetic inventory receipt");
const sha256 = createHash("sha256").update(bytes).digest("hex");
const context = (permissions: string[]): AuthorizationContext => ({
  organizationId, userId, userState: "ACTIVE",
  grants: permissions.map(permission => ({ permission, scopeType: "ORGANIZATION", scopeId: null })),
});
const request = (id: string = lotId) => GET(new NextRequest("https://qms.example.test/receipt-evidence"), {
  params: Promise.resolve({ lotId: id }),
});

describe("inventory receipt evidence download", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.authenticate.mockResolvedValue(context(["inventory.read"]));
    mocks.find.mockResolvedValue({ id: fileId, sha256, storageKey: "private/receipt", originalName: "Lot receipt.txt" });
    mocks.get.mockResolvedValue(bytes);
  });

  it("requires inventory permission and validates the lot ID before lookup", async () => {
    mocks.authenticate.mockResolvedValueOnce(context(["document.read"]));
    expect((await request()).status).toBe(403);
    expect((await request("invalid")).status).toBe(422);
    expect(mocks.find).not.toHaveBeenCalled();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it("downloads the linked file and audits access against the exact lot", async () => {
    const response = await request();
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(bytes.toString());
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="Lot-receipt.txt"');
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.find).toHaveBeenCalledWith(organizationId, lotId, false);
    expect(mocks.audit).toHaveBeenCalledWith({ data: expect.objectContaining({
      organizationId, actorUserId: userId, action: "FILE_DOWNLOADED", entityId: fileId,
      newHash: sha256, metadata: { evidenceDomain: "INVENTORY", materialLotId: lotId },
    }) });
  });

  it("passes the document permission for legacy linked evidence", async () => {
    mocks.authenticate.mockResolvedValue(context(["inventory.read", "document.read"]));
    expect((await request()).status).toBe(200);
    expect(mocks.find).toHaveBeenCalledWith(organizationId, lotId, true);
  });

  it("withholds missing evidence and evidence with a mismatched checksum", async () => {
    mocks.find.mockResolvedValueOnce(null);
    expect((await request()).status).toBe(404);
    expect(mocks.get).not.toHaveBeenCalled();
    mocks.get.mockResolvedValueOnce(Buffer.from("Different contents"));
    expect((await request()).status).toBe(409);
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("withholds the attachment when an audit event cannot be recorded", async () => {
    mocks.audit.mockRejectedValueOnce(new Error("Audit write failed"));
    const response = await request();
    expect(response.status).toBe(500);
    expect(response.headers.get("content-disposition")).toBeNull();
  });
});
