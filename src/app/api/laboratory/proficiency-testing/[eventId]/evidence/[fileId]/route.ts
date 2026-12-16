import { type NextRequest } from "next/server";
import { z } from "zod";
import { findLinkedPtFile } from "@/lib/laboratory/proficiency-testing-evidence";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { evaluateAuthorization } from "@/lib/security/authorization";
import { downloadAuditedEvidence, evidenceDownloadError as fail } from "@/lib/storage/audited-evidence-download";

const schema = z.object({ eventId: z.uuid(), fileId: z.uuid() });
export async function GET(request: NextRequest, { params }: { params: Promise<{ eventId: string; fileId: string }> }) {
  try {
    const context = await authenticateRequest(request);
    if (!evaluateAuthorization(context, { organizationId: context.organizationId, permission: "lab_test.read" }).allowed) {
      return fail("Access denied.", 403);
    }
    const { eventId, fileId } = schema.parse(await params);
    const file = await findLinkedPtFile(context, eventId, fileId);
    if (!file) return fail("Supporting file is unavailable for this proficiency testing event.", 404);
    return await downloadAuditedEvidence(context, file, {
      evidenceDomain: "PROFICIENCY-TESTING", proficiencyTestingEventId: eventId,
    }, "proficiency-testing-evidence");
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return fail("Authentication required.", 401);
    if (error instanceof z.ZodError) return fail("Invalid supporting file request.", 422);
    return fail("Supporting file could not be downloaded.", 500);
  }
}
