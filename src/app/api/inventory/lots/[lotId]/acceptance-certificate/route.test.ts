import { createHash, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthorizationContext } from "@/lib/security/authorization";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(), findCertificate: vi.fn(), findFile: vi.fn(), get: vi.fn(), audit: vi.fn(),
}));
vi.mock("@/lib/security/authenticated-request", () => ({
  authenticateRequest: mocks.authenticate,
  AuthenticationRequiredError: class extends Error {},
}));
vi.mock("@/lib/inventory/acceptance-certificate", () => ({ findAcceptanceCertificate: mocks.findCertificate }));
vi.mock("@/lib/inventory/lot-evidence-download", () => ({ findAcceptanceEvidenceFile: mocks.findFile }));
vi.mock("@/lib/storage/s3", () => ({ PrivateObjectStorage: class { get = mocks.get; } }));
vi.mock("@/lib/db", () => ({ db: { auditEvent: { create: mocks.audit } } }));

const organizationId = randomUUID();
const userId = randomUUID();
const lotId = randomUUID();
const certificateId = randomUUID();
const fileId = randomUUID();
const bytes = Buffer.from("Synthetic acceptance verification");
const sha256 = createHash("sha256").update(bytes).digest("hex");
const details = { summary: "Receipt independently reviewed", recordedBy: "Synthetic Operator", recordedAt: "2026-11-27T19:00:00.000Z" };
const context = (...permissions: string[]): AuthorizationContext => ({
  organizationId, userId, userState: "ACTIVE",
  grants: permissions.map(permission => ({ permission, scopeType: "ORGANIZATION", scopeId: null })),
});
const request = (download = false) => GET(new NextRequest(`https://qms.example.test/acceptance-certificate${download ? "?download=1" : ""}`), {
  params: Promise.resolve({ lotId }),
});

describe("lot acceptance certificate", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.authenticate.mockResolvedValue(context("inventory.read"));
    mocks.findCertificate.mockResolvedValue(details);
    mocks.findFile.mockResolvedValue({ id: fileId, certificateId, sha256, storageKey: "private/acceptance", originalName: "Acceptance evidence.txt" });
    mocks.get.mockResolvedValue(bytes);
  });

  it("requires inventory read permission for both the certificate and its evidence", async () => {
    mocks.authenticate.mockResolvedValue(context("document.read"));
    expect((await request()).status).toBe(403);
    expect((await request(true)).status).toBe(403);
    expect(mocks.findCertificate).not.toHaveBeenCalled();
    expect(mocks.findFile).not.toHaveBeenCalled();
  });

  it("returns certificate details without fetching the attachment", async () => {
    const response = await request();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ data: details });
    expect(mocks.findCertificate).toHaveBeenCalledWith(organizationId, lotId);
    expect(mocks.findFile).not.toHaveBeenCalled();
    expect(mocks.get).not.toHaveBeenCalled();
    mocks.findCertificate.mockResolvedValueOnce(null);
    expect((await request()).status).toBe(404);
  });

  it("serves the verified evidence and links its audit entry to the lot and certificate", async () => {
    const response = await request(true);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(bytes.toString());
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="Acceptance-evidence.txt"');
    expect(mocks.findFile).toHaveBeenCalledWith(organizationId, lotId, false);
    expect(mocks.audit).toHaveBeenCalledWith({ data: expect.objectContaining({
      organizationId, actorUserId: userId, action: "FILE_DOWNLOADED", entityId: fileId, newHash: sha256,
      metadata: { evidenceDomain: "INVENTORY", materialLotId: lotId, acceptanceCertificateId: certificateId },
    }) });
  });

  it("checks document permission for legacy evidence and withholds an unavailable attachment", async () => {
    mocks.authenticate.mockResolvedValue(context("inventory.read", "document.read"));
    mocks.findFile.mockResolvedValueOnce(null);
    expect((await request(true)).status).toBe(404);
    expect(mocks.findFile).toHaveBeenCalledWith(organizationId, lotId, true);
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});
