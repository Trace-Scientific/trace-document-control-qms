import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { listQaPerformance } from "@/lib/qa/performance";
import { QaAccessDenied } from "@/lib/qa/plans";

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
const period = z.enum(["ANNUAL", "MONTHLY", "CUSTOM"]).nullable();

export async function GET(request: NextRequest) {
  try {
    const context = await authenticateRequest(request);
    const filter = period.parse(request.nextUrl.searchParams.get("period"));
    const asOf = new Date().toISOString().slice(0, 10);
    return NextResponse.json({ data: await listQaPerformance(context, filter, asOf), asOf }, { headers });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401, headers });
    }
    if (error instanceof QaAccessDenied) {
      return NextResponse.json({ error: "QA read permission required" }, { status: 403, headers });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: "Invalid plan period filter" }, { status: 400, headers });
    }
    console.error("QA performance query failed", error);
    return NextResponse.json({ error: "Unable to load QA performance" }, { status: 500, headers });
  }
}
