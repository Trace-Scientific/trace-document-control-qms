import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  authenticateRequest,
  AuthenticationRequiredError,
} from "@/lib/security/authenticated-request";
import {
  ApprovalAssignmentConflictError,
  ApprovalAssignmentService,
  ApprovalAssignmentValidationError,
} from "@/lib/documents/approval-assignment";
import { PrismaApprovalAssignmentStore } from "@/lib/documents/approval-assignment-store";

const schema = z.object({
  workflowTaskId: z.string().uuid(),
  approverUserId: z.string().uuid(),
  expectedAssigneeUserId: z.string().uuid().nullable(),
  expectedAssignmentRevision: z.number().int().nonnegative().max(2147483646),
  reason: z.string().trim().min(1).max(4000),
});

const service = new ApprovalAssignmentService(new PrismaApprovalAssignmentStore());

function errorResponse(error: unknown) {
  if (error instanceof AuthenticationRequiredError)
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  if (error instanceof ApprovalAssignmentConflictError)
    return NextResponse.json({ error: error.message }, { status: 409 });
  if (error instanceof z.ZodError || error instanceof ApprovalAssignmentValidationError)
    return NextResponse.json({ error: "The approval assignment is invalid" }, { status: 422 });
  if (error instanceof Error && error.message === "Access denied")
    return NextResponse.json({ error: "Access denied" }, { status: 403 });
  return NextResponse.json({ error: "Unable to manage approval assignment" }, { status: 500 });
}

export async function GET(request: NextRequest) {
  try {
    const context = await authenticateRequest(request);
    try {
      const result = await service.list(context, context.organizationId);
      return NextResponse.json({ data: result }, { status: 200, headers: { "Cache-Control": "private, no-store" } });
    } catch (error) {
      if (!(error instanceof Error) || error.message !== "Access denied") throw error;
      const result = await service.listApprovers(context, context.organizationId);
      return NextResponse.json({ data: result }, { status: 200, headers: { "Cache-Control": "private, no-store" } });
    }
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const context = await authenticateRequest(request);
    const input = schema.parse(await request.json());
    const result = await service.assign(context, {
      organizationId: context.organizationId,
      ...input,
    });
    return NextResponse.json({ data: result }, { status: 200, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
