import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { findAcceptanceCertificate } from "@/lib/inventory/acceptance-certificate";
import { findAcceptanceEvidenceFile } from "@/lib/inventory/lot-evidence-download";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { evaluateAuthorization, requireAuthorization } from "@/lib/security/authorization";
import { downloadAuditedEvidence, evidenceDownloadError as fail } from "@/lib/storage/audited-evidence-download";

export async function GET(request: NextRequest, { params }: { params: Promise<{ lotId: string }> }) {
  const download = request.nextUrl.searchParams.get("download") === "1";
  try {
    const context = await authenticateRequest(request);
    const { organizationId } = context;
    requireAuthorization(context, { organizationId, permission: "inventory.read" });

    const lotId = z.uuid().parse((await params).lotId);
    if (download) {
      const canReadDocuments = evaluateAuthorization(context, { organizationId, permission: "document.read" }).allowed;
      const file = await findAcceptanceEvidenceFile(organizationId, lotId, canReadDocuments);
      if (!file) return fail("Acceptance evidence is unavailable for this lot or account.", 404);
      return await downloadAuditedEvidence(context, file, {
        evidenceDomain: "INVENTORY", materialLotId: lotId, acceptanceCertificateId: file.certificateId,
      }, "acceptance-evidence");
    }

    const data = await findAcceptanceCertificate(organizationId, lotId);
    if (!data) return fail("Acceptance certificate is unavailable for this lot.", 404);
    return NextResponse.json({ data }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return fail("Authentication required.", 401);
    if (error instanceof Error && error.message === "Access denied") return fail("Access denied.", 403);
    if (error instanceof z.ZodError) return fail("Invalid lot identifier.", 422);
    return fail(download ? "Acceptance evidence could not be downloaded." : "Acceptance certificate could not be loaded.", 500);
  }
}
