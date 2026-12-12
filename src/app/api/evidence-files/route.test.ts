import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthorizationContext } from "@/lib/security/authorization";
import { GET, POST } from "./route";

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(), query: vi.fn(), list: vi.fn(), create: vi.fn(), audit: vi.fn(), put: vi.fn(),
}));
vi.mock("@/lib/security/authenticated-request", () => ({
  authenticateRequest: mocks.authenticate,
  AuthenticationRequiredError: class extends Error {},
}));
vi.mock("@/lib/db", () => ({
  db: { $queryRaw: mocks.query, fileObject: { findMany: mocks.list, create: mocks.create }, auditEvent: { create: mocks.audit } },
}));
vi.mock("@/lib/storage/s3", () => ({ PrivateObjectStorage: class { put = mocks.put; } }));

const organizationId = "10000000-0000-4000-8000-000000000001";
const userId = "10000000-0000-4000-8000-000000000002";
const fileId = "10000000-0000-4000-8000-000000000003";
const url = "https://qms.example.test/api/evidence-files?domain=records";
const contents = "Synthetic regulated record evidence.";
const sha256 = createHash("sha256").update(contents).digest("hex");
const context = (...permissions: string[]): AuthorizationContext => ({
  organizationId, userId, userState: "ACTIVE",
  grants: permissions.map(permission => ({ permission, scopeType: "ORGANIZATION", scopeId: null })),
});

function upload() {
  const data = new FormData();
  data.append("file", new File([contents], "synthetic-record.txt", { type: "text/plain" }));
  return POST(new NextRequest(url, { method: "POST", body: data }));
}

describe("Record creation evidence", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.authenticate.mockResolvedValue(context("record.create"));
  });

  it("requires record creation permission to list or upload supporting files", async () => {
    mocks.authenticate.mockResolvedValue(context("record.read", "personnel.manage"));
    expect((await GET(new NextRequest(url))).status).toBe(403);
    expect((await upload()).status).toBe(403);
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.put).not.toHaveBeenCalled();
  });

  it("queries only the creator's tenant-scoped record uploads and keeps pending files visible to the picker", async () => {
    mocks.query.mockResolvedValue([{ id: fileId, status: "PENDING_SCAN", sizeBytes: 20n }]);

    const response = await GET(new NextRequest(url));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: [{ id: fileId, status: "PENDING_SCAN", sizeBytes: "20" }] });
    expect(mocks.list).not.toHaveBeenCalled();
    const [query] = mocks.query.mock.calls[0];
    expect(query.values).toEqual([organizationId, userId]);
    expect(query.text).toContain('uploaded."organizationId" = f."organizationId"');
    expect(query.text).toContain('f."uploadedByUserId" = $2::uuid');
    expect(query.text).toContain("uploaded.\"metadata\"->>'evidenceDomain' = 'RECORDS'");
  });

  it("stores a record upload privately with a pending scan and the record evidence audit domain", async () => {
    mocks.create.mockResolvedValue({ id: fileId, status: "PENDING_SCAN", sha256, originalName: "synthetic-record.txt" });
    const response = await upload();

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ data: { id: fileId, status: "PENDING_SCAN", sha256 } });
    expect(mocks.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      organizationId, uploadedByUserId: userId, status: "PENDING_SCAN", sha256,
    }) });
    expect(mocks.put).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^${organizationId}/.+/synthetic-record\\.txt$`)),
      new TextEncoder().encode(contents),
      "text/plain",
    );
    expect(mocks.audit).toHaveBeenCalledWith({ data: expect.objectContaining({
      organizationId, actorUserId: userId, entityId: fileId, newHash: sha256,
      metadata: expect.objectContaining({ evidenceDomain: "RECORDS" }),
    }) });
  });
});

describe.each([
  { domain: "validation", read: "lab_test.read", manage: "lab_test.manage" },
  { domain: "management-review", read: "management_review.read", manage: "management_review.manage" },
  { domain: "accreditation", read: "requirement_evidence.read", manage: "requirement_evidence.manage" },
  { domain: "proficiency-testing", read: "lab_test.read", manage: "lab_test.manage" },
])("$domain evidence", ({ domain, read, manage }) => {
  const evidenceUrl = "https://qms.example.test/api/evidence-files?domain=" + domain;

  beforeEach(() => vi.resetAllMocks());

  function uploadEvidence(origin: string) {
    const data = new FormData();
    data.append("file", new File([contents], "supporting-evidence.txt", { type: "text/plain" }));
    return POST(new NextRequest(evidenceUrl, { method: "POST", headers: { Origin: origin }, body: data }));
  }

  it("lists only tenant uploads for the requested domain and requires separate permission for uploads", async () => {
    mocks.authenticate.mockResolvedValue(context(read));
    mocks.query.mockResolvedValue([{ id: fileId, status: "PENDING_SCAN", sizeBytes: 20n }]);

    expect((await GET(new NextRequest(evidenceUrl))).status).toBe(200);
    const [query] = mocks.query.mock.calls[0];
    expect(query.values).toEqual([organizationId]);
    expect(query.text).toContain(`upload.metadata->>'evidenceDomain' = '${domain.toUpperCase()}'`);
    expect((await uploadEvidence("https://qms.example.test")).status).toBe(403);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("rejects cross-origin requests and audits new files as domain uploads pending scanning", async () => {
    mocks.authenticate.mockResolvedValue(context(manage));
    mocks.create.mockResolvedValue({ id: fileId, status: "PENDING_SCAN", sha256, originalName: "supporting-evidence.txt" });

    expect((await uploadEvidence("https://unrelated.example.test")).status).toBe(403);
    expect(mocks.create).not.toHaveBeenCalled();
    expect((await uploadEvidence("https://qms.example.test")).status).toBe(201);
    expect(mocks.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      organizationId, uploadedByUserId: userId, status: "PENDING_SCAN",
    }) });
    expect(mocks.audit).toHaveBeenCalledWith({ data: expect.objectContaining({
      organizationId, entityId: fileId, newHash: sha256,
      metadata: expect.objectContaining({ evidenceDomain: domain.toUpperCase() }),
    }) });
  });
});
