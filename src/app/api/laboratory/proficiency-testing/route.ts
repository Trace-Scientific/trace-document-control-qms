import { NextRequest,NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest,AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { ProficiencyTestingError,ProficiencyTestingService } from "@/lib/laboratory/proficiency-testing";
import { canEscalatePtEvent, escalatePtEvent } from "@/lib/laboratory/proficiency-testing-quality-event";
import { QualityEventValidationError } from "@/lib/quality/events";
import { canAssignPtEvent,ptAssignmentRevision } from "@/lib/laboratory/pt-work-assignment";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { evaluateAuthorization } from "@/lib/security/authorization";

const service=new ProficiencyTestingService();
const schema=z.discriminatedUnion("action",[
  z.object({action:z.literal("create_program"),programCode:z.string().max(120),providerName:z.string().max(240),laboratoryTestId:z.string().uuid(),laboratoryMethodId:z.string().uuid()}),
  z.object({action:z.literal("create_event"),proficiencyTestingProgramId:z.string().uuid(),eventCode:z.string().max(120),laboratoryMethodVersionId:z.string().uuid(),dueAt:z.string().datetime().nullish(),ownerUserId:z.uuid().nullish()}).strict(),
  ptAssignmentRevision,
  z.object({action:z.literal("transition_event"),proficiencyTestingEventId:z.string().uuid(),toStatus:z.enum(["OPEN","CANCELLED","CLOSED"]),reason:z.string().max(2000)}),
  z.object({action:z.literal("submit_result"),proficiencyTestingEventId:z.string().uuid(),reportedResult:z.string().max(10000),evidenceFileId:z.string().uuid().nullish(),reason:z.string().max(2000)}),
  z.object({action:z.literal("score_event"),proficiencyTestingEventId:z.string().uuid(),outcome:z.enum(["SATISFACTORY","UNSATISFACTORY"]),scoreSummary:z.string().max(10000),evidenceFileId:z.string().uuid().nullish(),reason:z.string().max(2000)}),
  z.object({action:z.literal("add_follow_up"),proficiencyTestingEventId:z.string().uuid(),description:z.string().max(10000),evidenceFileId:z.string().uuid().nullish()}),
  z.object({ action: z.literal("escalate_event"), proficiencyTestingEventId: z.uuid(), severity: z.enum(["LOW","MEDIUM","HIGH","CRITICAL"]), reason: z.string().trim().min(1).max(2000) })
]);

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET(request: NextRequest) {
  try {
    const context = await authenticateRequest(request);
    const organizationId = context.organizationId;
    if (!evaluateAuthorization(context, { organizationId, permission: "lab_test.read" }).allowed) {
      return reply({ error: "Access denied" }, 403);
    }
    const eventId = request.nextUrl.searchParams.get("eventId");
    if (eventId !== null) {
      const record = await service.eventRecord(context, z.string().uuid().parse(eventId));
      return record ? reply({ data: record }) : reply({ error: "PT event not found" }, 404);
    }
    if (request.nextUrl.searchParams.get("view") === "workspace") {
      const canAssign=canAssignPtEvent(context);
      const [programs, catalog, assignmentOwners] = await Promise.all([service.list(context, organizationId), service.catalog(context), canAssign?service.assignmentOwners(context):Promise.resolve([])]);
      return reply({ data: { programs, catalog, canEscalate: canEscalatePtEvent(context),canAssign,assignmentOwners } });
    }
    return reply({ data: await service.list(context, organizationId) });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return reply({ error: "Authentication required" }, 401);
    if (error instanceof z.ZodError) return reply({ error: "Invalid event ID" }, 422);
    return reply({ error: "Unable to load proficiency testing" }, 500);
  }
}

export async function POST(request: NextRequest) {
  try {
    const origin = request.headers.get("origin");
    if (origin !== null && origin !== request.nextUrl.origin && !isSameOriginBrowserMutation(request)) return reply({ error: "Invalid origin" }, 403);
    const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (contentType !== "application/json") return reply({ error: "JSON required" }, 415);
    const context = await authenticateRequest(request);
    const organizationId = context.organizationId;
    if (!evaluateAuthorization(context, { organizationId, permission: "lab_test.manage" }).allowed) {
      return reply({ error: "Access denied" }, 403);
    }

    const input = schema.parse(await request.json());
    if (input.action === "create_program") return reply({ data: await service.createProgram(context, { ...input, organizationId }) }, 201);
    if (input.action === "revise_assignment" || input.action === "create_event" && input.ownerUserId) {
      if(!canAssignPtEvent(context)||!isSameOriginBrowserMutation(request))return reply({error:"Access denied"},403);
      if(input.action==="revise_assignment")return reply({data:await service.reviseAssignment(context,{...input,organizationId})});
    }
    if (input.action === "create_event") return reply({ data: await service.createEvent(context, { ...input, organizationId }) }, 201);
    if (input.action === "transition_event") return reply({ data: await service.transitionEvent(context, { ...input, organizationId }) });
    if (input.action === "submit_result") return reply({ data: await service.submitResult(context, { ...input, organizationId }) });
    if (input.action === "score_event") return reply({ data: await service.scoreEvent(context, { ...input, organizationId }) });
    if (input.action === "escalate_event") {
      if (!canEscalatePtEvent(context)) return reply({ error: "Access denied" }, 403);
      const result = await escalatePtEvent(context, input.proficiencyTestingEventId, { severity: input.severity, reason: input.reason });
      return reply({ data: result }, result.created ? 201 : 200);
    }
    return reply({ data: await service.addFollowUp(context, { ...input, organizationId }) });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return reply({ error: "Authentication required" }, 401);
    if (error instanceof z.ZodError || error instanceof SyntaxError) return reply({ error: "Invalid proficiency testing request" }, 422);
    if (error instanceof ProficiencyTestingError || error instanceof QualityEventValidationError) return reply({ error: error.message }, 409);
    return reply({ error: "Proficiency testing operation failed" }, 500);
  }
}
