import { type NextRequest } from "next/server";
import { z } from "zod";
import { findAccreditationFile } from "@/lib/audits/accreditation-files";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { evaluateAuthorization } from "@/lib/security/authorization";
import { downloadAuditedEvidence, evidenceDownloadError as fail } from "@/lib/storage/audited-evidence-download";

const schema = z.object({ requirementId: z.uuid(), evidenceId: z.uuid() });
export async function GET(request: NextRequest, { params }: { params: Promise<{ requirementId: string; evidenceId: string }> }) {
  try {
    const context = await authenticateRequest(request);
    if (!evaluateAuthorization(context, { organizationId: context.organizationId, permission: "requirement_evidence.read" }).allowed) {
      return fail("Access denied.", 403);
    }
    const { requirementId, evidenceId } = schema.parse(await params);
    const file = await findAccreditationFile(context, requirementId, evidenceId);
    if (!file) return fail("Supporting file is unavailable for this requirement.", 404);
    return await downloadAuditedEvidence(context, file, {
      evidenceDomain: "ACCREDITATION", accreditationRequirementId: requirementId, requirementEvidenceId: evidenceId,
    }, "accreditation-evidence");
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return fail("Authentication required.", 401);
    if (error instanceof z.ZodError) return fail("Invalid supporting file request.", 422);
    return fail("Supporting file could not be downloaded.", 500);
  }
}
