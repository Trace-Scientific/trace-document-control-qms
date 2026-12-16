import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { exportQaInspectionEvidence } from "@/lib/qa/inspection-evidence";
import { QaAccessDenied } from "@/lib/qa/plans";

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };

export async function POST(request: NextRequest, { params }: { params: Promise<{ planId: string }> }) {
  try {
    if (!isSameOriginBrowserMutation(request)) {
      return NextResponse.json({ error: "Invalid origin" }, { status: 403, headers });
    }
    const context = await authenticateRequest(request);
    const planId = z.uuid().parse((await params).planId).toLowerCase();
    const evidence = await exportQaInspectionEvidence(context, planId);
    if (!evidence) {
      return NextResponse.json({ error: "Approved or closed QA program unavailable" }, { status: 404, headers });
    }
    return new NextResponse(evidence.html, {
      headers: {
        ...headers, "Content-Type": "text/html; charset=utf-8",
        "Content-Disposition": `attachment; filename="${evidence.filename}"`,
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401, headers });
    }
    if (error instanceof QaAccessDenied) {
      return NextResponse.json({ error: "QA read and report export permissions are required" }, { status: 403, headers });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: "Invalid QA program identifier" }, { status: 400, headers });
    }
    console.error("QA inspection evidence export failed", error);
    return NextResponse.json({ error: "Unable to export QA inspection evidence" }, { status: 500, headers });
  }
}
