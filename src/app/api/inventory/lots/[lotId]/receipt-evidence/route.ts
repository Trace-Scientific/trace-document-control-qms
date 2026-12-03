import { type NextRequest } from "next/server";
import { z } from "zod";
import { findReceiptEvidenceFile } from "@/lib/inventory/receipt-evidence-download";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { evaluateAuthorization, requireAuthorization } from "@/lib/security/authorization";
import { downloadAuditedEvidence, evidenceDownloadError as fail } from "@/lib/storage/audited-evidence-download";

export async function GET(request: NextRequest, { params }: { params: Promise<{ lotId: string }> }) {
  try {
    const context = await authenticateRequest(request);
    const { organizationId } = context;
    requireAuthorization(context, { organizationId, permission: "inventory.read" });

    const lotId = z.uuid().parse((await params).lotId);
    const canReadDocuments = evaluateAuthorization(context, { organizationId, permission: "document.read" }).allowed;
    const file = await findReceiptEvidenceFile(organizationId, lotId, canReadDocuments);
    if (!file) return fail("Receipt evidence is unavailable for this lot or account.", 404);

    return await downloadAuditedEvidence(context, file, { evidenceDomain: "INVENTORY", materialLotId: lotId }, "receipt-evidence");
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return fail("Authentication required.", 401);
    if (error instanceof Error && error.message === "Access denied") return fail("Access denied.", 403);
    if (error instanceof z.ZodError) return fail("Invalid lot identifier.", 422);
    return fail("Receipt evidence could not be downloaded.", 500);
  }
}
