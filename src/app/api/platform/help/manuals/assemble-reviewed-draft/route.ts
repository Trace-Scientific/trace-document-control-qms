import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { respondHelpContentError } from "@/lib/platform/help-content-api";
import { ControlledUserManualAssemblyService } from "@/lib/platform/controlled-user-manual-assembly";

import { requirePlatformAuthorization } from "@/lib/platform/authorization";
import { getManualSourceManifest } from "@/lib/platform/manual-source-manifest";

const service = new ControlledUserManualAssemblyService();
const schema = z.object({
  reason: z.string().trim().min(1).max(1000),
  version: z.string().trim().min(1).max(20).optional(),
  expectedSourceDigest: z.string().regex(/^[a-f0-9]{64}$/),
});

export async function GET(request: NextRequest) {
  try {
    const context = await authenticatePlatformRequest(request);
    requirePlatformAuthorization(context, { permission: "platform.help.manage" });
    return NextResponse.json({ data: getManualSourceManifest() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return respondHelpContentError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const context = await authenticatePlatformRequest(request);
    const { reason, version, expectedSourceDigest } = schema.parse(await request.json());
    return NextResponse.json({ data: await service.assembleReviewedDraft(context, reason, version, expectedSourceDigest) }, { status: 201 });
  } catch (error) {
    return respondHelpContentError(error);
  }
}
