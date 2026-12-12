import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { respondHelpContentError } from "@/lib/platform/help-content-api";
import { HelpContentService } from "@/lib/platform/help-content";
const service = new HelpContentService();
const schema = z.object({
  expectedLockVersion: z.number().int().positive(),
  effectiveAt: z.iso.datetime().transform((value) => new Date(value)).optional(),
  reason: z.string().trim().min(1).max(1000),
});

export async function POST(request: NextRequest, { params }: { params: Promise<{ releaseId: string }> }) {
  try {
    const context = await authenticatePlatformRequest(request);
    const { releaseId } = await params;
    const input = schema.parse(await request.json());
    return NextResponse.json({ data: await service.publishManualRelease(context, { releaseId, ...input }) });
  } catch (error) {
    return respondHelpContentError(error);
  }
}
