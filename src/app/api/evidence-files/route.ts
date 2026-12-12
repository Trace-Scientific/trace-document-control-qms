import { createHash, randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { listAccreditationFiles } from "@/lib/audits/accreditation-files";
import { listReviewEvidence } from "@/lib/audits/management-review-evidence";
import { db } from "@/lib/db";
import { listInventoryEvidence } from "@/lib/inventory/lot-evidence-policy";
import { listPtEvidenceFiles } from "@/lib/laboratory/proficiency-testing-evidence";
import { listValidationEvidence } from "@/lib/laboratory/validation-evidence";
import { listRecordEvidence } from "@/lib/records/record-evidence-policy";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { requireAuthorization } from "@/lib/security/authorization";
import { PrivateObjectStorage } from "@/lib/storage/s3";

const MAX_BYTES = 25 * 1024 * 1024;
const allowedTypes = new Set([
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "image/jpeg",
  "image/png",
  "image/tiff",
  "text/plain",
  "text/csv",
]);
const safeName = (name: string) => name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 180) || "evidence";

type EvidenceDomain = "personnel" | "training" | "quality" | "equipment" | "inventory" | "records" | "validation" | "management-review" | "accreditation" | "proficiency-testing";
function getDomain(request: NextRequest): EvidenceDomain {
  const value = request.nextUrl.searchParams.get("domain");
  if (value === "training" || value === "quality" || value === "equipment" || value === "inventory" || value === "records" || value === "validation" || value === "management-review" || value === "accreditation" || value === "proficiency-testing") return value;
  return "personnel";
}
function readPermission(domain: EvidenceDomain) {
  if (domain === "training") return "training.read";
  if (domain === "quality") return "quality_event.read";
  if (domain === "equipment") return "equipment.read";
  if (domain === "inventory") return "inventory.read";
  if (domain === "validation" || domain === "proficiency-testing") return "lab_test.read";
  if (domain === "management-review") return "management_review.read";
  if (domain === "accreditation") return "requirement_evidence.read";
  if (domain === "records") return "record.create";
  return "personnel.read";
}
function managePermission(domain: EvidenceDomain) {
  if (domain === "training") return "training.manage";
  if (domain === "quality") return "quality_event.manage";
  if (domain === "equipment") return "equipment.manage";
  if (domain === "inventory") return "inventory.manage";
  if (domain === "validation" || domain === "proficiency-testing") return "lab_test.manage";
  if (domain === "management-review") return "management_review.manage";
  if (domain === "accreditation") return "requirement_evidence.manage";
  if (domain === "records") return "record.create";
  return "personnel.manage";
}

export async function GET(request: NextRequest) {
  try {
    const context = await authenticateRequest(request);
    const domain = getDomain(request);
    requireAuthorization(context, { organizationId: context.organizationId, permission: readPermission(domain) });
    const rows = domain === "records" ? await listRecordEvidence(context)
      : domain === "accreditation" ? await listAccreditationFiles(context.organizationId)
      : domain === "management-review" ? await listReviewEvidence(context.organizationId)
      : domain === "proficiency-testing" ? await listPtEvidenceFiles(context.organizationId)
      : domain === "validation" ? await listValidationEvidence(context.organizationId)
      : domain === "inventory" ? await listInventoryEvidence(context)
      : await db.fileObject.findMany({
      where: { organizationId: context.organizationId },
      select: { id: true, originalName: true, mimeType: true, sizeBytes: true, sha256: true, status: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    return NextResponse.json({ data: rows.map((row) => ({ ...row, sizeBytes: row.sizeBytes.toString() })) });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    return NextResponse.json({ error: "Evidence files could not be loaded" }, { status: 403 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const context = await authenticateRequest(request);
    const domain = getDomain(request);
    requireAuthorization(context, { organizationId: context.organizationId, permission: managePermission(domain) });
    if ((domain === "validation" || domain === "management-review" || domain === "accreditation" || domain === "proficiency-testing") && request.headers.get("origin") !== request.nextUrl.origin) {
      return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
    }
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File) || file.size < 1 || file.size > MAX_BYTES || !allowedTypes.has(file.type)) {
      return NextResponse.json({ error: "Unsupported evidence file or file size" }, { status: 400 });
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const hash = createHash("sha256").update(bytes).digest("hex");
    const id = randomUUID();
    const key = `${context.organizationId}/${id}/${safeName(file.name)}`;
    const row = await db.fileObject.create({
      data: {
        id,
        organizationId: context.organizationId,
        storageKey: key,
        originalName: safeName(file.name),
        mimeType: file.type,
        sizeBytes: file.size,
        sha256: hash,
        status: "PENDING_SCAN",
        uploadedByUserId: context.userId,
      },
    });
    try {
      await new PrivateObjectStorage().put(key, bytes, file.type);
      await db.auditEvent.create({
        data: {
          organizationId: context.organizationId,
          actorUserId: context.userId,
          action: "EVIDENCE_FILE_UPLOADED_PENDING_SCAN",
          entityType: "FileObject",
          entityId: row.id,
          newHash: hash,
          metadata: { originalName: row.originalName, sizeBytes: file.size, mimeType: file.type, evidenceDomain: domain.toUpperCase() },
        },
      });
    } catch {
      await db.fileObject.update({ where: { id: row.id }, data: { status: "QUARANTINED" } });
      throw new Error("Storage failed");
    }
    return NextResponse.json({ data: { id: row.id, status: row.status, sha256: row.sha256 } }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    if (error instanceof Error && error.message === "Access denied") return NextResponse.json({ error: "Access denied" }, { status: 403 });
    return NextResponse.json({ error: "Evidence file upload could not be completed" }, { status: 503 });
  }
}
