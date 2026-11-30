import { createHash, randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { Prisma } from "@prisma/client";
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

type EvidenceDomain = "personnel" | "training" | "quality" | "equipment" | "inventory";
function getDomain(request: NextRequest): EvidenceDomain {
  const value = request.nextUrl.searchParams.get("domain");
  if (value === "training" || value === "quality" || value === "equipment" || value === "inventory") return value;
  return "personnel";
}
function readPermission(domain: EvidenceDomain) {
  if (domain === "training") return "training.read";
  if (domain === "quality") return "quality_event.read";
  if (domain === "equipment") return "equipment.read";
  if (domain === "inventory") return "inventory.read";
  return "personnel.read";
}
function managePermission(domain: EvidenceDomain) {
  if (domain === "training") return "training.manage";
  if (domain === "quality") return "quality_event.manage";
  if (domain === "equipment") return "equipment.manage";
  if (domain === "inventory") return "inventory.manage";
  return "personnel.manage";
}

export async function GET(request: NextRequest) {
  try {
    const context = await authenticateRequest(request);
    const domain = getDomain(request);
    requireAuthorization(context, { organizationId: context.organizationId, permission: readPermission(domain) });
    // Inventory lists only its own uploaded evidence and files already linked to its lots.
    // Tenant and inventory.read checks are applied before this query; other domains are unchanged.
    const inventoryEvidenceIds = domain === "inventory"
      ? await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          SELECT "entityId" AS id FROM "AuditEvent"
          WHERE "organizationId" = ${context.organizationId}::uuid
            AND "entityType" = 'FileObject'
            AND "action" = 'EVIDENCE_FILE_UPLOADED_PENDING_SCAN'
            AND "metadata"->>'evidenceDomain' = 'INVENTORY'
          UNION
          SELECT "evidenceFileId" AS id FROM "MaterialLot"
          WHERE "organizationId" = ${context.organizationId}::uuid AND "evidenceFileId" IS NOT NULL
        `)
      : null;
    const rows = await db.fileObject.findMany({
      where: { organizationId: context.organizationId, ...(inventoryEvidenceIds ? { id: { in: inventoryEvidenceIds.map(row => row.id) } } : {}) },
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
    return NextResponse.json({ error: "Evidence file upload could not be completed" }, { status: 503 });
  }
}
