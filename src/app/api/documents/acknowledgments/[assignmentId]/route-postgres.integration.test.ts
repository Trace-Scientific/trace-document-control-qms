import { createHash, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import type { AuthorizationContext } from "@/lib/security/authorization";
import { hashPassword } from "@/lib/security/crypto";
import { POST } from "../route";
import { GET } from "./route";

const { authenticate, getObject } = vi.hoisted(() => ({
  authenticate: vi.fn(),
  getObject: vi.fn(),
}));
vi.mock("@/lib/security/authenticated-request", () => ({
  authenticateRequest: authenticate,
  AuthenticationRequiredError: class extends Error {},
}));
vi.mock("@/lib/storage/s3", () => ({
  PrivateObjectStorage: class { get = getObject; },
}));

const enabled = process.env.RUN_DEMO_FIXTURE_INTEGRATION === "1";
const disposableUrl = "postgresql://trace_qms_test:local_integration_test_only@127.0.0.1:5433/trace_qms_integration_test?schema=public";
const baseUrl = "https://qms.example.test/api/documents/acknowledgments";
const bytes = Buffer.from("Synthetic controlled attachment for QMS verification");
const sha256 = createHash("sha256").update(bytes).digest("hex");
const password = "synthetic-acknowledgment-password";

function setAuthenticatedActor(organizationId: string, userId: string, permitted = true) {
  authenticate.mockResolvedValue({
    organizationId, userId, userState: "ACTIVE",
    grants: permitted ? [{ permission: "document.acknowledge", scopeType: "ORGANIZATION", scopeId: null }] : [],
  } satisfies AuthorizationContext);
}

function load(assignmentId: string, download = true) {
  const url = new URL(`${baseUrl}/${assignmentId}`);
  if (download) url.searchParams.set("download", "1");
  return GET(new NextRequest(url), { params: Promise.resolve({ assignmentId }) });
}

function complete(organizationId: string, assignmentId: string, suppliedPassword = password) {
  return POST(new NextRequest(baseUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      operation: "COMPLETE", organizationId, assignmentId, confirmed: true, password: suppliedPassword,
    }),
  }));
}

describe.skipIf(!enabled)("assigned acknowledgment content and completion in migrated PostgreSQL", () => {
  beforeAll(async () => {
    expect(process.env.DATABASE_URL).toBe(disposableUrl);
    const [identity] = await db.$queryRaw<{ name: string; username: string }[]>
      `SELECT current_database() AS name, current_user AS username`;
    expect(identity).toEqual({ name: "trace_qms_integration_test", username: "trace_qms_test" });
  });

  beforeEach(() => {
    vi.resetAllMocks();
    getObject.mockResolvedValue(bytes);
  });

  afterAll(async () => db.$disconnect());

  async function createFixture() {
    const { id: organizationId } = await db.organization.create({ data: {
      loginCode: `ack-${randomUUID()}`, legalName: "Synthetic QMS tenant", displayName: "Synthetic QMS tenant",
    } });
    const { id: userId } = await db.user.create({ data: {
      organizationId, email: "recipient@example.invalid", firstName: "Synthetic", lastName: "Recipient", status: "ACTIVE",
    } });
    await db.credential.create({ data: { organizationId, userId, passwordHash: hashPassword(password) } });
    const documentType = await db.documentType.create({ data: { organizationId, code: "SOP", name: "Synthetic SOP" } });
    const file = await db.fileObject.create({ data: {
      organizationId, uploadedByUserId: userId, storageKey: "private/synthetic.txt",
      originalName: "Synthetic attachment.txt", mimeType: "text/plain",
      sizeBytes: bytes.length, sha256, status: "AVAILABLE",
    } });
    setAuthenticatedActor(organizationId, userId);

    async function assign(number: string, content: "attachment" | "text" | "combined") {
      const document = await db.document.create({ data: {
        organizationId, documentTypeId: documentType.id, documentNumber: number, title: "Synthetic SOP",
      } });
      const revision = await db.documentVersion.create({ data: {
        organizationId, documentId: document.id, authoredByUserId: userId, status: "EFFECTIVE",
        versionNumber: 1, revisionLabel: "1.0", effectiveAt: new Date(), changeSummary: "Synthetic fixture",
        contentHash: createHash("sha256").update(number).digest("hex"),
        contentText: content === "attachment" ? null : "Synthetic controlled text",
        fileId: content === "text" ? null : file.id,
      } });
      const assignment = await db.acknowledgmentAssignment.create({ data: {
        organizationId, documentId: document.id, documentVersionId: revision.id,
        assignedToUserId: userId, assignedByUserId: userId,
      } });
      return { revision, assignment };
    }

    return { organizationId, userId, file, assign };
  }

  it("denies access for another tenant, another recipient, missing permission, and inactive assignments", async () => {
    const { organizationId, userId, assign } = await createFixture();
    const { assignment } = await assign("SOP-001", "combined");
    const outsider = await createFixture();
    expect((await load(assignment.id, false)).status).toBe(403);
    expect((await load(assignment.id)).status).toBe(403);

    const coworker = await db.user.create({ data: {
      organizationId, email: "coworker@example.invalid", firstName: "Synthetic", lastName: "Coworker", status: "ACTIVE",
    } });
    setAuthenticatedActor(organizationId, coworker.id);
    expect((await load(assignment.id, false)).status).toBe(403);
    expect((await load(assignment.id)).status).toBe(403);
    setAuthenticatedActor(organizationId, userId, false);
    expect((await load(assignment.id)).status).toBe(403);

    setAuthenticatedActor(organizationId, userId);
    await db.user.update({ where: { id: userId }, data: { status: "INACTIVE" } });
    expect((await load(assignment.id)).status).toBe(403);
    await db.user.update({ where: { id: userId }, data: { status: "ACTIVE" } });
    await db.acknowledgmentAssignment.update({ where: { id: assignment.id }, data: { status: "CANCELLED" } });
    expect((await load(assignment.id)).status).toBe(403);
    expect(getObject).not.toHaveBeenCalled();
    expect(await db.auditEvent.count({ where: { organizationId: { in: [organizationId, outsider.organizationId] } } })).toBe(0);
  });

  it("withholds unavailable or invalid bytes and records no retrieval evidence", async () => {
    const { organizationId, file, assign } = await createFixture();
    const { assignment } = await assign("SOP-001", "attachment");
    await db.fileObject.update({ where: { id: file.id }, data: { status: "QUARANTINED" } });
    expect((await load(assignment.id)).status).toBe(404);
    expect(getObject).not.toHaveBeenCalled();
    await db.fileObject.update({ where: { id: file.id }, data: { status: "AVAILABLE" } });
    getObject.mockResolvedValueOnce(Buffer.from("Corrupted synthetic copy"));
    expect((await load(assignment.id)).status).toBe(409);
    getObject.mockRejectedValueOnce(new Error("Synthetic storage outage"));
    expect((await load(assignment.id)).status).toBe(500);
    expect((await complete(organizationId, assignment.id)).status).toBe(409);
    expect(await db.auditEvent.count({ where: { organizationId } })).toBe(0);
    expect(await db.electronicSignature.count({ where: { organizationId } })).toBe(0);
    expect(await db.acknowledgmentAssignment.findUnique({ where: { id: assignment.id } })).toMatchObject({ status: "ASSIGNED" });
  });

  it("requires a verified retrieval per assignment, then records the exact signed revision once", async () => {
    const { organizationId, userId, file, assign } = await createFixture();
    const { assignment, revision } = await assign("SOP-001", "combined");
    const unrelated = await assign("SOP-002", "attachment");
    const metadata = await load(assignment.id, false);
    expect(await metadata.json()).toMatchObject({ data: {
      id: revision.id, contentText: "Synthetic controlled text", file: { originalName: file.originalName },
    } });
    expect(getObject).not.toHaveBeenCalled();

    const download = await load(unrelated.assignment.id);
    expect(download.status).toBe(200);
    expect(await download.text()).toBe(bytes.toString());
    expect(download.headers.get("cache-control")).toBe("private, no-store");
    expect(download.headers.get("content-disposition")).toContain("Synthetic%20attachment.txt");
    const genericDownload = {
      organizationId, actorUserId: userId, action: "FILE_DOWNLOADED",
      entityType: "FileObject", entityId: file.id, newHash: sha256,
    };
    await db.auditEvent.createMany({ data: [
      genericDownload,
      {
        ...genericDownload, correlationId: assignment.id,
        metadata: { purpose: "DOCUMENT_ACKNOWLEDGMENT", documentVersionId: unrelated.revision.id },
      },
    ] });
    expect((await complete(organizationId, assignment.id)).status).toBe(409);

    expect((await load(assignment.id)).status).toBe(200);
    expect((await complete(organizationId, assignment.id, "incorrect")).status).toBe(401);
    const results = await Promise.all([complete(organizationId, assignment.id), complete(organizationId, assignment.id)]);
    expect(results.filter(response => response.status === 200)).toHaveLength(1);
    expect((await load(assignment.id)).status).toBe(403);
    const [signature] = await db.electronicSignature.findMany({ where: { organizationId } });
    expect(signature).toMatchObject({ signerUserId: userId, documentVersionId: revision.id, meaning: "ACKNOWLEDGED" });
    expect(await db.acknowledgmentCompletion.count({ where: { organizationId, assignmentId: assignment.id } })).toBe(1);

    const receipt = await db.auditEvent.findFirstOrThrow({ where: {
      organizationId, action: "FILE_DOWNLOADED", correlationId: assignment.id,
      metadata: { path: ["documentVersionId"], equals: revision.id },
    } });
    expect(receipt).toMatchObject({
      actorUserId: userId, entityId: file.id, newHash: sha256,
      metadata: { purpose: "DOCUMENT_ACKNOWLEDGMENT", documentVersionId: revision.id },
    });
    const completed = await db.auditEvent.findFirstOrThrow({ where: {
      organizationId, action: "DOCUMENT_VERSION_ACKNOWLEDGED", entityId: assignment.id,
    } });
    expect(completed.metadata).toMatchObject({ attachmentDownloadAuditEventId: receipt.id, signatureId: signature.id });
    expect((await complete(organizationId, unrelated.assignment.id)).status).toBe(200);
  });

  it("preserves text-only signing without attachment retrieval", async () => {
    const { organizationId, assign } = await createFixture();
    const { assignment, revision } = await assign("SOP-001", "text");
    expect(await (await load(assignment.id, false)).json()).toMatchObject({ data: {
      id: revision.id, contentText: "Synthetic controlled text", file: null,
    } });
    expect((await load(assignment.id)).status).toBe(404);
    expect((await complete(organizationId, assignment.id)).status).toBe(200);
    expect(getObject).not.toHaveBeenCalled();
  });
});
