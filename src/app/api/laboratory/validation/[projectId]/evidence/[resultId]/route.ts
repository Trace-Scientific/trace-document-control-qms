import { type NextRequest } from "next/server";
import { z } from "zod";
import { findValidationResultEvidence } from "@/lib/laboratory/validation-evidence";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { evaluateAuthorization } from "@/lib/security/authorization";
import { downloadAuditedEvidence, evidenceDownloadError as fail } from "@/lib/storage/audited-evidence-download";

const paramsSchema = z.object({ projectId: z.uuid(), resultId: z.uuid() });

export async function GET(request: NextRequest, { params }: { params: Promise<{ projectId: string; resultId: string }> }) {
  try {
    const context = await authenticateRequest(request);
    if (!evaluateAuthorization(context, { organizationId: context.organizationId, permission: "lab_test.read" }).allowed) {
      return fail("Access denied.", 403);
    }
    const { projectId, resultId } = paramsSchema.parse(await params);
    const file = await findValidationResultEvidence(context, projectId, resultId);
    if (!file) return fail("Supporting file is unavailable for this validation result.", 404);
    return await downloadAuditedEvidence(context, file, {
      evidenceDomain: "VALIDATION", validationProjectId: projectId, validationResultId: resultId,
    }, "validation-evidence");
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return fail("Authentication required.", 401);
    if (error instanceof z.ZodError) return fail("Invalid supporting file request.", 422);
    return fail("Supporting file could not be downloaded.", 500);
  }
}
