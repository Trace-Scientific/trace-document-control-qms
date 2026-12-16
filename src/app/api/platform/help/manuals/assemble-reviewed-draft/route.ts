import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { respondHelpContentError } from "@/lib/platform/help-content-api";
import { ControlledUserManualAssemblyService } from "@/lib/platform/controlled-user-manual-assembly";

const service = new ControlledUserManualAssemblyService();
const schema = z.object({
  reason: z.string().trim().min(1).max(1000),
  version: z.string().trim().min(1).max(20).optional(),
});

export async function POST(request: NextRequest) {
  try {
    const context = await authenticatePlatformRequest(request);
    const { reason, version } = schema.parse(await request.json());
    return NextResponse.json({ data: await service.assembleReviewedDraft(context, reason, version) }, { status: 201 });
  } catch (error) {
    return respondHelpContentError(error);
  }
}
