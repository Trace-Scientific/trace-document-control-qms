import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuditAccreditationError, AuditAccreditationService } from "@/lib/audits/accreditation";
import { accreditationPermissions, getAuditRecord, listAccreditationWork, listProgramRequirements } from "@/lib/audits/accreditation-records";
import { auditAssignmentFields,auditAssignmentRevision } from "@/lib/audits/audit-work-assignment";
import { findingSeverities } from "@/lib/audits/accreditation-workspace";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";

const service = new AuditAccreditationService();
const code = z.string().trim().min(1).max(120);
const title = z.string().trim().min(1).max(240);
const description = z.string().trim().min(1).max(10000);
const reason = z.string().trim().min(1).max(2000);
const schema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("create-program"), programCode: code, name: title, authorityName: title }),
  z.object({ operation: z.literal("add-requirement"), accreditationProgramId: z.uuid(), requirementCode: code, title, requirementText: description }),
  z.object({ operation: z.literal("create-audit"), auditNumber: code, title, scope: description,
    accreditationProgramId: z.uuid().nullish(), scheduledStartAt: z.iso.datetime({ offset: true }).nullish(),assignment:auditAssignmentFields.optional() }),
  z.object({ operation: z.literal("add-finding"), auditId: z.uuid(), findingNumber: code, severity: z.enum(findingSeverities),
    description, requirementId: z.uuid().nullish(),assignment:auditAssignmentFields.optional() }),
  auditAssignmentRevision.extend({operation:z.literal("revise-assignment")}).strict(),
  z.object({ operation: z.literal("transition-audit"), auditId: z.uuid(), toStatus: z.enum(["IN_PROGRESS", "COMPLETED", "CANCELLED"]), reason }),
  z.object({ operation: z.literal("transition-finding"), auditFindingId: z.uuid(), toStatus: z.enum(["OPEN", "UNDER_REVIEW", "CLOSED"]), reason }),
]);

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function failure(error: unknown) {
  if (error instanceof AuthenticationRequiredError) return reply({ error: "Authentication required" }, 401);
  if (error instanceof Error && error.message === "Access denied") return reply({ error: "Access denied" }, 403);
  if (error instanceof AuditAccreditationError) return reply({ error: error.message }, 400);
  if (error instanceof z.ZodError || error instanceof SyntaxError) return reply({ error: "Invalid audit or accreditation request" }, 400);
  console.error("Audit and accreditation request failed", error);
  return reply({ error: "Audit or accreditation request failed" }, 500);
}

export async function GET(request: NextRequest) {
  try {
    const context = await authenticateRequest(request);
    const permissions = accreditationPermissions(context);
    const auditId = request.nextUrl.searchParams.get("auditId");
    const programId = request.nextUrl.searchParams.get("programId");
    if (auditId !== null) {
      if (!permissions.auditRead) return reply({ error: "Access denied" }, 403);
      const audit = await getAuditRecord(context, z.uuid().parse(auditId));
      return audit ? reply({ data: audit }) : reply({ error: "Audit not found" }, 404);
    }
    if (programId !== null) {
      if (!permissions.programRead) return reply({ error: "Access denied" }, 403);
      const requirements = await listProgramRequirements(context, z.uuid().parse(programId));
      return requirements ? reply({ data: requirements }) : reply({ error: "Accreditation program not found" }, 404);
    }
    if (!permissions.auditRead && !permissions.programRead && !permissions.evidenceRead) return reply({ error: "Access denied" }, 403);
    return reply({ data: await listAccreditationWork(context) });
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
    const permissions = accreditationPermissions(context);
    const input = schema.parse(await request.json());
    const payload = { organizationId: context.organizationId };
    if (input.operation === "create-program" || input.operation === "add-requirement") {
      if (!permissions.programManage) return reply({ error: "Access denied" }, 403);
      if (input.operation === "create-program") return reply({ data: await service.createProgram(context, { ...input, ...payload }) });
      return reply({ data: await service.addRequirement(context, { ...input, ...payload }) });
    }
    if (!permissions.auditManage) return reply({ error: "Access denied" }, 403);
    if(input.operation==="revise-assignment"){
      if(!permissions.auditRead)return reply({error:"Access denied"},403);
      if(origin!==request.nextUrl.origin)return reply({error:"Invalid origin"},403);
      return reply({data:await service.reviseAssignment(context,{...input,...payload})});
    }
    if((input.operation==="create-audit"||input.operation==="add-finding")&&input.assignment){
      if(!permissions.auditRead)return reply({error:"Access denied"},403);
      if(origin!==request.nextUrl.origin)return reply({error:"Invalid origin"},403);
    }
    if (input.operation === "create-audit") return reply({ data: await service.createAudit(context, { ...input, ...payload }) });
    if (input.operation === "add-finding") return reply({ data: await service.addFinding(context, { ...input, ...payload }) });
    if (input.operation === "transition-audit") return reply({ data: await service.transitionAudit(context, { ...input, ...payload }) });
    return reply({ data: await service.transitionFinding(context, { ...input, ...payload }) });
  } catch (error) {
    return failure(error);
  }
}
