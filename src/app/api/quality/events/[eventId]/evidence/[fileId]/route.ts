import { type NextRequest } from "next/server";
import { z } from "zod";
import { findQualityEvidenceFile } from "@/lib/quality/evidence-download";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { evaluateAuthorization, requireAuthorization } from "@/lib/security/authorization";
import { downloadAuditedEvidence, evidenceDownloadError as fail } from "@/lib/storage/audited-evidence-download";

const paramsSchema = z.object({ eventId: z.uuid(), fileId: z.uuid() });

export async function GET(request: NextRequest, { params }: { params: Promise<{ eventId: string; fileId: string }> }) {
  try {
    const context = await authenticateRequest(request);
    const { organizationId } = context;
    requireAuthorization(context, { organizationId, permission: "quality_event.read" });

    const { eventId, fileId } = paramsSchema.parse(await params);
    const canReadDocuments = evaluateAuthorization(context, { organizationId, permission: "document.read" }).allowed;
    const file = await findQualityEvidenceFile(organizationId, eventId, fileId, canReadDocuments);
    if (!file) return fail("Supporting file is unavailable for this event or account.", 404);

    return await downloadAuditedEvidence(context, file, { evidenceDomain: "QUALITY", qualityEventId: eventId }, "quality-evidence");
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return fail("Authentication required.", 401);
    if (error instanceof Error && error.message === "Access denied") return fail("Access denied.", 403);
    if (error instanceof z.ZodError) return fail("Invalid supporting file request.", 422);
    return fail("Supporting file could not be downloaded.", 500);
  }
}
