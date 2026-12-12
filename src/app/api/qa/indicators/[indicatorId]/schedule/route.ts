import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { QaAccessDenied } from "@/lib/qa/plans";
import { getQaMeasurementSchedule } from "@/lib/qa/schedule-records";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";

const yearInput = z.string().regex(/^\d{1,4}$/).transform(Number).pipe(z.number().int().min(1).max(9999));
function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ indicatorId: string }> }) {
  try {
    const context = await authenticateRequest(request);
    const indicatorId = z.uuid().parse((await params).indicatorId);
    const year = yearInput.optional().parse(request.nextUrl.searchParams.get("year") ?? undefined);
    const schedule = await getQaMeasurementSchedule(context, indicatorId, year);
    return schedule ? reply({ data: schedule }) : reply({ error: "Schedule unavailable for this indicator" }, 404);
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return reply({ error: "Authentication required" }, 401);
    if (error instanceof QaAccessDenied) return reply({ error: "Access denied" }, 403);
    if (error instanceof z.ZodError) return reply({ error: "Invalid indicator or year" }, 400);
    console.error("QA measurement schedule failed", error);
    return reply({ error: "Unable to load the measurement schedule" }, 500);
  }
}
