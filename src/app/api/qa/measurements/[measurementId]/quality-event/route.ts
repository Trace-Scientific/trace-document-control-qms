import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { QaAccessDenied, QaConflict } from "@/lib/qa/plans";
import { QualityEventValidationError } from "@/lib/quality/events";
import { initiateQaMeasurementQualityEvent } from "@/lib/qa/measurement-quality-event";

type Params = { params: Promise<{ measurementId: string }> };
function reply(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: NextRequest, { params }: Params) {
  try {
    if (!isSameOriginBrowserMutation(request)) return reply({ error: "Invalid origin" }, 403);
    if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return reply({ error: "JSON required" }, 415);
    const context = await authenticateRequest(request);
    const id = z.string().uuid().parse((await params).measurementId);
    const result = await initiateQaMeasurementQualityEvent(context, id, await request.json());
    return reply({ data: result }, result.created ? 201 : 200);
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return reply({ error: "Authentication required" }, 401);
    if (error instanceof QaAccessDenied) return reply({ error: "Access denied" }, 403);
    if (error instanceof QaConflict || error instanceof QualityEventValidationError) return reply({ error: error.message }, 409);
    if (error instanceof z.ZodError || error instanceof SyntaxError) return reply({ error: "Invalid request" }, 400);
    console.error("QA measurement escalation failed", error);
    return reply({ error: "Unable to initiate quality event" }, 500);
  }
}
