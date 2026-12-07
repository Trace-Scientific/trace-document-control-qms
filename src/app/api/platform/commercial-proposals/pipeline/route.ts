import { NextRequest, NextResponse } from "next/server";
import { authenticatePlatformRequest, PlatformAuthenticationRequiredError } from "@/lib/platform/authenticated-request";
import { PlatformAuthorizationError } from "@/lib/platform/authorization";
import { TraceQmsProposalStore } from "@/lib/platform/trace-qms-proposal-store";

export async function GET(request: NextRequest) {
  try {
    const context = await authenticatePlatformRequest(request);
    return NextResponse.json({ data: await new TraceQmsProposalStore().pipelineSummary(context) },
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof PlatformAuthenticationRequiredError) return NextResponse.json({ error: "Platform authentication required" }, { status: 401 });
    if (error instanceof PlatformAuthorizationError) return NextResponse.json({ error: "Platform access denied" }, { status: 403 });
    return NextResponse.json({ error: "Pipeline summary unavailable" }, { status: 500 });
  }
}
