import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { LaboratoryTestMethodService } from "@/lib/laboratory/test-methods";
import { LaboratoryValidationError, LaboratoryValidationService } from "@/lib/laboratory/validation";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { validationAssignmentFields,validationAssignmentRevision } from "@/lib/laboratory/validation-assignment";
import { canAssignLaboratoryWork } from "@/lib/laboratory/work-owners";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { evaluateAuthorization } from "@/lib/security/authorization";

const service = new LaboratoryValidationService();
const catalog = new LaboratoryTestMethodService();
const reason = z.string().trim().min(1).max(2000);
const schema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("create-project"), projectNumber: z.string().trim().min(1).max(120),
    title: z.string().trim().min(1).max(240), objective: z.string().trim().min(1).max(10000),
    laboratoryMethodId: z.uuid(), laboratoryMethodVersionId: z.uuid(), assignment:validationAssignmentFields.optional() }).strict(),
  validationAssignmentRevision,
  z.object({ operation: z.literal("add-criterion"), validationProjectId: z.uuid(),
    criterionCode: z.string().trim().min(1).max(120), description: z.string().trim().min(1).max(10000),
    acceptanceRule: z.string().trim().min(1).max(10000) }),
  z.object({ operation: z.literal("transition-project"), validationProjectId: z.uuid(),
    toStatus: z.enum(["IN_PROGRESS", "COMPLETED", "CANCELLED"]), reason }),
  z.object({ operation: z.literal("record-result"), validationProjectId: z.uuid(), validationCriterionId: z.uuid(),
    outcome: z.enum(["PASS", "FAIL"]), observedResult: z.string().trim().min(1).max(10000),
    evidenceFileId: z.uuid().nullish() }),
  z.object({ operation: z.literal("activate-method"), laboratoryMethodId: z.uuid(), validationProjectId: z.uuid().optional(), reason }),
]);

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET(request: NextRequest) {
  try {
    const context = await authenticateRequest(request);
    const { organizationId } = context;
    if (!evaluateAuthorization(context, { organizationId, permission: "lab_test.read" }).allowed) {
      return reply({ error: "Access denied" }, 403);
    }
    const id = request.nextUrl.searchParams.get("projectId");
    if (id !== null) {
      const project = await service.detail(context, z.uuid().parse(id));
      return project ? reply({ data: project }) : reply({ error: "Validation project not found" }, 404);
    }
    const projects = await service.list(context);
    const canManage = canAssignLaboratoryWork(context);
    const [methodCatalog,assignmentOwners]=canManage?await Promise.all([catalog.catalog(context),service.assignmentOwners(context)]):[null,[]];
    return reply({ data: { projects, catalog:methodCatalog,assignmentOwners } });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return reply({ error: "Authentication required" }, 401);
    if (error instanceof z.ZodError) return reply({ error: "Invalid project ID" }, 422);
    return reply({ error: "Unable to load validation projects" }, 500);
  }
}

export async function POST(request: NextRequest) {
  try {
    const origin = request.headers.get("origin");
    if (origin !== null && origin !== request.nextUrl.origin && !isSameOriginBrowserMutation(request)) return reply({ error: "Invalid origin" }, 403);
    const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (contentType !== "application/json") return reply({ error: "JSON required" }, 415);
    const context = await authenticateRequest(request);
    const { organizationId } = context;
    if (!evaluateAuthorization(context, { organizationId, permission: "lab_test.manage" }).allowed) {
      return reply({ error: "Access denied" }, 403);
    }

    const input = schema.parse(await request.json());
    if(input.operation==="revise-assignment"||input.operation==="create-project"&&input.assignment){
      if(!canAssignLaboratoryWork(context)||!isSameOriginBrowserMutation(request))return reply({error:"Access denied"},403);
      if(input.operation==="revise-assignment")return reply({data:await service.reviseAssignment(context,{...input,organizationId})});
    }
    if (input.operation === "create-project") return reply({ data: await service.createProject(context, { ...input, organizationId }) });
    if (input.operation === "add-criterion") return reply({ data: await service.addCriterion(context, { ...input, organizationId }) });
    if (input.operation === "transition-project") return reply({ data: await service.transitionProject(context, { ...input, organizationId }) });
    if (input.operation === "record-result") return reply({ data: await service.recordResult(context, { ...input, organizationId }) });
    return reply({ data: await service.activateValidatedMethod(context, { ...input, organizationId }) });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return reply({ error: "Authentication required" }, 401);
    if (error instanceof LaboratoryValidationError) return reply({ error: error.message }, 400);
    if (error instanceof z.ZodError || error instanceof SyntaxError) return reply({ error: "Invalid validation request" }, 400);
    return reply({ error: "Laboratory validation operation failed" }, 500);
  }
}
