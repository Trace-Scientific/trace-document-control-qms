import { type NextRequest } from "next/server";
import { z } from "zod";
import { findReviewInputEvidence } from "@/lib/audits/management-review-evidence";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { evaluateAuthorization } from "@/lib/security/authorization";
import { downloadAuditedEvidence, evidenceDownloadError as fail } from "@/lib/storage/audited-evidence-download";

const paramsSchema = z.object({ reviewId: z.uuid(), inputId: z.uuid() });

export async function GET(request: NextRequest, { params }: { params: Promise<{ reviewId: string; inputId: string }> }) {
  try {
    const context = await authenticateRequest(request);
    if (!evaluateAuthorization(context, { organizationId: context.organizationId, permission: "management_review.read" }).allowed) {
      return fail("Access denied.", 403);
    }
    const { reviewId, inputId } = paramsSchema.parse(await params);
    const file = await findReviewInputEvidence(context, reviewId, inputId);
    if (!file) return fail("Supporting file is unavailable for this review input.", 404);
    return await downloadAuditedEvidence(context, file, {
      evidenceDomain: "MANAGEMENT-REVIEW", managementReviewId: reviewId, managementReviewInputId: inputId,
    }, "management-review-evidence");
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return fail("Authentication required.", 401);
    if (error instanceof z.ZodError) return fail("Invalid supporting file request.", 422);
    return fail("Supporting file could not be downloaded.", 500);
  }
}
