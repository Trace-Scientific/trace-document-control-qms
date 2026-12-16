import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { exportAccreditationCoverage } from "@/lib/audits/accreditation-coverage-export";
import { assessmentOutcomes, evidenceTypes } from "@/lib/audits/accreditation-workspace";
import { RequirementEvidenceError, RequirementEvidenceService } from "@/lib/audits/requirement-evidence";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { evaluateAuthorization } from "@/lib/security/authorization";

const service = new RequirementEvidenceService();
const text = z.string().trim().min(1).max(10000);
const time = z.iso.datetime({ offset: true }).nullish();
const schema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("add-evidence"), accreditationRequirementId: z.uuid(), evidenceFileId: z.uuid(),
    evidenceType: z.enum(evidenceTypes), description: text, effectiveAt: time, expiresAt: time }),
  z.object({ operation: z.literal("assess-requirement"), accreditationRequirementId: z.uuid(),
    outcome: z.enum(assessmentOutcomes), rationale: text }),
  z.object({ operation: z.literal("list-coverage"), accreditationProgramId: z.uuid() }),
]);
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers });
}

function failure(error: unknown) {
  if (error instanceof AuthenticationRequiredError) return reply({ error: "Authentication required" }, 401);
  if (error instanceof RequirementEvidenceError) return reply({ error: error.message }, 400);
  if (error instanceof z.ZodError || error instanceof SyntaxError) return reply({ error: "Invalid requirement evidence request" }, 400);
  console.error("Requirement evidence request failed", error);
  return reply({ error: "Requirement evidence request failed" }, 500);
}

export async function GET(request: NextRequest) {
  try {
    const context = await authenticateRequest(request);
    const { organizationId } = context;
    if (!evaluateAuthorization(context, { organizationId, permission: "requirement_evidence.read" }).allowed) {
      return reply({ error: "Access denied" }, 403);
    }
    const params = request.nextUrl.searchParams;
    const exportId = params.get("exportProgramId");
    if (exportId !== null) {
      if (!evaluateAuthorization(context, { organizationId, permission: "report.export" }).allowed) {
        return reply({ error: "Access denied" }, 403);
      }
      const report = await exportAccreditationCoverage(context, z.uuid().parse(exportId));
      if (!report) return reply({ error: "Accreditation program not found" }, 404);
      return new NextResponse(report.csv, { headers: {
        ...headers, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${report.filename}"`,
      } });
    }
    const requirementId = params.get("requirementId");
    if (requirementId !== null) {
      const record = await service.detail(context, z.uuid().parse(requirementId));
      return record ? reply({ data: record }) : reply({ error: "Requirement not found" }, 404);
    }
    const accreditationProgramId = z.uuid().parse(params.get("programId"));
    return reply({ data: await service.listCoverage(context, { organizationId, accreditationProgramId }) });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const origin = request.headers.get("origin");
    if (origin !== null && origin !== request.nextUrl.origin) return reply({ error: "Invalid origin" }, 403);
    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      return reply({ error: "JSON required" }, 415);
    }
    const context = await authenticateRequest(request);
    const { organizationId } = context;
    const input = schema.parse(await request.json());
    const permission = input.operation === "list-coverage" ? "requirement_evidence.read" : "requirement_evidence.manage";
    if (!evaluateAuthorization(context, { organizationId, permission }).allowed) return reply({ error: "Access denied" }, 403);

    if (input.operation === "add-evidence") return reply({ data: await service.addEvidence(context, { ...input, organizationId }) });
    if (input.operation === "assess-requirement") return reply({ data: await service.assessRequirement(context, { ...input, organizationId }) });
    return reply({ data: await service.listCoverage(context, { ...input, organizationId }) });
  } catch (error) {
    return failure(error);
  }
}
