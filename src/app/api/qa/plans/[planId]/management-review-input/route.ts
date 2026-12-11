import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ManagementReviewError, ManagementReviewService } from "@/lib/audits/management-reviews";
import { qaReportPeriod } from "@/lib/qa/performance-report";
import { QaAccessDenied } from "@/lib/qa/plans";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";

type Params = { params: Promise<{ planId: string }> };
const payload = qaReportPeriod.safeExtend({ managementReviewId: z.uuid() });
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
const service = new ManagementReviewService();

function failure(error: unknown) {
  let status = 500;
  let message = "Unable to complete the management review operation";
  if (error instanceof AuthenticationRequiredError) {
    status = 401;
    message = "Authentication required";
  } else if (error instanceof QaAccessDenied || (error instanceof Error && error.message === "Access denied")) {
    status = 403;
    message = "QA read and management review management permissions are required";
  } else if (error instanceof z.ZodError || error instanceof SyntaxError) {
    status = 400;
    message = "Invalid management review or reporting period";
  } else if (error instanceof ManagementReviewError) {
    status = 409;
    message = error.message;
  } else {
    console.error("QA management review input failed", error);
  }
  return NextResponse.json({ error: message }, { status, headers });
}

export async function GET(request: NextRequest) {
  try {
    const context = await authenticateRequest(request);
    return NextResponse.json({ data: await service.listOpenReviewsForQa(context) }, { headers });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest, { params }: Params) {
  try {
    if (!isSameOriginBrowserMutation(request)) {
      return NextResponse.json({ error: "Invalid origin" }, { status: 403, headers });
    }
    if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
      return NextResponse.json({ error: "JSON required" }, { status: 415, headers });
    }
    const context = await authenticateRequest(request);
    const planId = z.uuid().parse((await params).planId);
    const data = await service.addQaPerformanceInput(context, { ...payload.parse(await request.json()), planId });
    return NextResponse.json({ data }, { status: data.created ? 201 : 200, headers });
  } catch (error) {
    return failure(error);
  }
}
