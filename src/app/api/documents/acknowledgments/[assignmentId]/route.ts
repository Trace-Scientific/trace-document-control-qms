import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { requireAuthorization } from "@/lib/security/authorization";
import { PrivateObjectStorage } from "@/lib/storage/s3";

export async function GET(request: NextRequest, { params }: { params: Promise<{ assignmentId: string }> }) {
  try {
    const context = await authenticateRequest(request);
    requireAuthorization(context, { organizationId: context.organizationId, permission: "document.acknowledge" });
    const id = z.string().uuid().parse((await params).assignmentId);
    const row = await db.acknowledgmentAssignment.findFirst({
      where: { id, organizationId: context.organizationId, assignedToUserId: context.userId, status: "ASSIGNED", recipient: { status: "ACTIVE" }, documentVersion: { status: "EFFECTIVE" } },
      select: { documentVersion: { select: { id: true, contentHash: true, contentText: true, file: true } } },
    });
    if (!row) return NextResponse.json({ error: "Access denied" }, { status: 403 });
    const revision = row.documentVersion;
    const file = revision.file?.organizationId === context.organizationId ? revision.file : null;
    if (request.nextUrl.searchParams.get("download") === "1") {
      if (!file || file.status !== "AVAILABLE") return NextResponse.json({ error: "File unavailable" }, { status: 404 });
      const bytes = await new PrivateObjectStorage().get(file.storageKey);
      const hash = createHash("sha256").update(bytes).digest("hex");
      if (hash !== file.sha256) return NextResponse.json({ error: "File integrity check failed" }, { status: 409 });
      await db.auditEvent.create({
        data: {
          organizationId: context.organizationId,
          actorUserId: context.userId,
          action: "FILE_DOWNLOADED",
          entityType: "FileObject",
          entityId: file.id,
          newHash: hash,
          correlationId: id,
          metadata: { purpose: "DOCUMENT_ACKNOWLEDGMENT", documentVersionId: revision.id },
        },
      });
      return new NextResponse(Buffer.from(bytes), { headers: { "content-type": "application/octet-stream", "content-disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(file.originalName).replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16)), "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });
    }
    return NextResponse.json({ data: { id: revision.id, contentHash: revision.contentHash, contentText: revision.contentText, file: file ? { originalName: file.originalName, status: file.status } : null } }, { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Invalid assignment" }, { status: 422 });
    if (error instanceof Error && error.message === "Access denied") return NextResponse.json({ error: "Access denied" }, { status: 403 });
    return NextResponse.json({ error: "Unable to load assigned content" }, { status: 500 });
  }
}
