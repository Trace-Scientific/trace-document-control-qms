import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { exportQaPerformance, qaReportPeriod } from "@/lib/qa/performance-report";
import { QaAccessDenied } from "@/lib/qa/plans";

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };

export async function POST(request: NextRequest, { params }: { params: Promise<{ planId: string }> }) {
  try {
    if (!isSameOriginBrowserMutation(request)) {
      return NextResponse.json({ error: "Invalid origin" }, { status: 403, headers });
    }
    if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
      return NextResponse.json({ error: "JSON required" }, { status: 415, headers });
    }
    const context = await authenticateRequest(request);
    const planId = z.uuid().parse((await params).planId);
    const report = await exportQaPerformance(context, planId, qaReportPeriod.parse(await request.json()));
    if (!report) {
      return NextResponse.json({ error: "Program unavailable for that reporting period" }, { status: 404, headers });
    }
    return new NextResponse(report.csv, {
      headers: { ...headers, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${report.filename}"` },
    });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401, headers });
    }
    if (error instanceof QaAccessDenied) {
      return NextResponse.json({ error: "QA read and report export permissions are required" }, { status: 403, headers });
    }
    if (error instanceof z.ZodError || error instanceof SyntaxError) {
      return NextResponse.json({ error: "Invalid reporting period" }, { status: 400, headers });
    }
    console.error("QA report export failed", error);
    return NextResponse.json({ error: "Unable to export QA performance" }, { status: 500, headers });
  }
}
