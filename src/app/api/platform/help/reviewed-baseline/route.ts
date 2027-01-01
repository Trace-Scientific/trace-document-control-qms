import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { respondHelpContentError } from "@/lib/platform/help-content-api";
import { ReviewedHelpBaselineService } from "@/lib/platform/reviewed-help-baseline-service";
import { getManualSourceManifest } from "@/lib/platform/manual-source-manifest";
const service = new ReviewedHelpBaselineService();
const schema = z.object({ action: z.enum(["assemble", "publish"]), reason: z.string().trim().min(1).max(1000), expectedSourceDigest: z.string().regex(/^[a-f0-9]{64}$/) });

export async function GET(request: NextRequest) {
  try {
    const context = await authenticatePlatformRequest(request);
    const slug = request.nextUrl.searchParams.get("slug");
    const data = slug === null ? await service.status(context) : service.preview(context, slug);
    return NextResponse.json({ data }, { headers: { "Cache-Control": "private, no-store", "X-Trace-Documentation-Source": getManualSourceManifest().sourceDigest } });
  } catch (error) {
    return respondHelpContentError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const context = await authenticatePlatformRequest(request);
    const input = schema.parse(await request.json());
    const data = input.action === "assemble"
      ? await service.assemble(context, input.reason, input.expectedSourceDigest)
      : await service.publish(context, input.reason, input.expectedSourceDigest);
    return NextResponse.json({ data });
  } catch (error) {
    return respondHelpContentError(error);
  }
}
