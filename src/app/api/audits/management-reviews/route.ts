import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getManagementReview, listAssignedReviewActions, listManagementReviews, listManagementReviewOwners } from "@/lib/audits/management-review-records";
import { readableReviewSnapshotSources } from "@/lib/audits/management-review-snapshots";
import { reviewInputTypes, reviewSnapshotSources } from "@/lib/audits/management-review-workspace";
import { ManagementReviewError, ManagementReviewService } from "@/lib/audits/management-reviews";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { evaluateAuthorization } from "@/lib/security/authorization";

const service = new ManagementReviewService();
const reason = z.string().trim().min(1).max(2000);
const description = z.string().trim().min(1).max(10000);
const transition = z.enum(["IN_PROGRESS", "COMPLETED", "CANCELLED"]);
const timestamp = z.iso.datetime({ offset: true }).nullish();
const schema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("create-review"), reviewNumber: z.string().trim().min(1).max(120),
    title: z.string().trim().min(1).max(240), scheduledAt: timestamp }),
  z.object({ operation: z.literal("add-input"), managementReviewId: z.uuid(),
    inputType: z.enum(reviewInputTypes), summary: description, evidenceFileId: z.uuid().nullish() }),
  z.object({ operation: z.literal("add-source-snapshot"), managementReviewId: z.uuid(), source: z.enum(reviewSnapshotSources) }),
  z.object({ operation: z.literal("add-decision"), managementReviewId: z.uuid(), decision: description, rationale: description }),
  z.object({ operation: z.literal("add-action"), managementReviewId: z.uuid(), description, ownerUserId: z.uuid(), dueAt: timestamp }),
  z.object({ operation: z.literal("revise-action-assignment"), managementReviewId: z.uuid(), managementReviewActionId: z.uuid(),
    expectedAssignmentVersion: z.number().int().min(0).max(2147483646), ownerUserId: z.uuid(),
    dueAt: z.iso.datetime({ offset: true }).nullable(), reason: z.string().trim().min(1).max(1000) }),
  z.object({ operation: z.literal("transition-review"), managementReviewId: z.uuid(), toStatus: transition, reason }),
  z.object({ operation: z.literal("transition-action"), managementReviewActionId: z.uuid(), toStatus: transition, reason }),
]);

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function failure(error: unknown) {
  if (error instanceof AuthenticationRequiredError) return reply({ error: "Authentication required" }, 401);
  if (error instanceof Error && error.message === "Access denied") return reply({ error: "Access denied" }, 403);
  if (error instanceof ManagementReviewError) return reply({ error: error.message }, 400);
  if (error instanceof z.ZodError || error instanceof SyntaxError) return reply({ error: "Invalid management review request" }, 400);
  console.error("Management review operation failed", error);
  return reply({ error: "Management review operation failed" }, 500);
}

export async function GET(request: NextRequest) {
  try {
    const context = await authenticateRequest(request);
    const { organizationId } = context;
    if (!evaluateAuthorization(context, { organizationId, permission: "management_review.read" }).allowed) {
      return reply({ error: "Access denied" }, 403);
    }
    const id = request.nextUrl.searchParams.get("reviewId");
    if (id !== null) {
      const review = await getManagementReview(context, z.uuid().parse(id));
      return review ? reply({ data: review }) : reply({ error: "Management review not found" }, 404);
    }
    const canManage = evaluateAuthorization(context, { organizationId, permission: "management_review.manage" }).allowed;
    const assigned = request.nextUrl.searchParams.get("assignedToMe") === "1";
    const [reviews, owners, assignedActions] = await Promise.all([
      listManagementReviews(context),
      canManage ? listManagementReviewOwners(context) : [],
      assigned ? listAssignedReviewActions(context) : undefined,
    ]);
    return reply({ data: { reviews, owners, canManage, assignedActions,
      snapshotSources: canManage ? readableReviewSnapshotSources(context) : [] } });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const origin = request.headers.get("origin");
    if (origin !== null && origin !== request.nextUrl.origin) return reply({ error: "Invalid origin" }, 403);
    const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (contentType !== "application/json") return reply({ error: "JSON required" }, 415);
    const context = await authenticateRequest(request);
    const { organizationId } = context;
    if (!evaluateAuthorization(context, { organizationId, permission: "management_review.manage" }).allowed) {
      return reply({ error: "Access denied" }, 403);
    }

    const input = schema.parse(await request.json());
    if (input.operation === "create-review") return reply({ data: await service.createReview(context, { ...input, organizationId }) });
    if (input.operation === "add-input") return reply({ data: await service.addInput(context, { ...input, organizationId }) });
    if (input.operation === "add-source-snapshot") {
      if (origin !== request.nextUrl.origin) return reply({ error: "Invalid origin" }, 403);
      if (!readableReviewSnapshotSources(context).includes(input.source)) return reply({ error: "Source access required" }, 403);
      const snapshot = await service.addSourceSnapshot(context, input);
      return reply({ data: snapshot }, snapshot.created ? 201 : 200);
    }
    if (input.operation === "add-decision") return reply({ data: await service.addDecision(context, { ...input, organizationId }) });
    if (input.operation === "add-action") return reply({ data: await service.addAction(context, { ...input, organizationId }) });
    if (input.operation === "revise-action-assignment") {
      if (origin !== request.nextUrl.origin) return reply({ error: "Invalid origin" }, 403);
      return reply({ data: await service.reviseActionAssignment(context, { ...input, organizationId }) }, 201);
    }
    if (input.operation === "transition-review") return reply({ data: await service.transitionReview(context, { ...input, organizationId }) });
    return reply({ data: await service.transitionAction(context, { ...input, organizationId }) });
  } catch (error) {
    return failure(error);
  }
}
