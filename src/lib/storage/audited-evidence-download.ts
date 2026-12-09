import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { db } from "../db";
import { PrivateObjectStorage } from "./s3";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

export function evidenceDownloadError(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers });
}

export async function downloadAuditedEvidence(
  context: { organizationId: string; userId: string },
  file: { id: string; storageKey: string; sha256: string; originalName: string },
  metadata: { evidenceDomain: "QUALITY"; qualityEventId: string } |
    { evidenceDomain: "PROFICIENCY-TESTING"; proficiencyTestingEventId: string } |
    { evidenceDomain: "ACCREDITATION"; accreditationRequirementId: string; requirementEvidenceId: string } |
    { evidenceDomain: "MANAGEMENT-REVIEW"; managementReviewId: string; managementReviewInputId: string } |
    { evidenceDomain: "VALIDATION"; validationProjectId: string; validationResultId: string } |
    { evidenceDomain: "INVENTORY"; materialLotId: string; acceptanceCertificateId?: string },
  fallbackName: string,
) {
  const bytes = await new PrivateObjectStorage().get(file.storageKey);
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (hash !== file.sha256) return evidenceDownloadError("Supporting file failed its integrity check.", 409);

  await db.auditEvent.create({ data: {
    organizationId: context.organizationId, actorUserId: context.userId,
    action: "FILE_DOWNLOADED", entityType: "FileObject", entityId: file.id, newHash: hash, metadata,
  } });
  const filename = file.originalName.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 180) || fallbackName;
  return new NextResponse(Buffer.from(bytes), { headers: {
    ...headers,
    "Content-Type": "application/octet-stream",
    "Content-Disposition": `attachment; filename="${filename}"`,
  } });
}
