import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { recordQaObjectiveReview } from "@/lib/qa/objective-reviews";
import { QaAccessDenied, QaConflict } from "@/lib/qa/plans";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";

const schema = z.object({ planId: z.uuid(), objectiveId: z.uuid() });
function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ planId: string; objectiveId: string }> }) {
  try {
    if (!isSameOriginBrowserMutation(request)) return reply({ error: "Invalid origin" }, 403);
    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      return reply({ error: "JSON required" }, 415);
    }
    const context = await authenticateRequest(request);
    const { planId, objectiveId } = schema.parse(await params);
    const result = await recordQaObjectiveReview(context, planId, objectiveId, await request.json());
    return reply({ data: result }, result.created ? 201 : 200);
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return reply({ error: "Authentication required" }, 401);
    if (error instanceof QaAccessDenied) return reply({ error: "Access denied" }, 403);
    if (error instanceof QaConflict) return reply({ error: error.message }, 409);
    if (error instanceof z.ZodError || error instanceof SyntaxError) return reply({ error: "Invalid objective review" }, 400);
    console.error("QA objective review failed", error);
    return reply({ error: "Unable to record the objective review" }, 500);
  }
}
