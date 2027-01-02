import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { AudienceDistributionService, AudienceDistributionConflictError, AudienceDistributionValidationError,
  MAX_DISTRIBUTION_AUDIENCES } from "@/lib/acknowledgments/audience-distribution";
import { PrismaAudienceDistributionStore } from "@/lib/acknowledgments/audience-distribution-store";

const service = new AudienceDistributionService(new PrismaAudienceDistributionStore());
const headers = { "Cache-Control": "private, no-store" };
const command = {
  versionId: z.uuid(), dueAt: z.iso.datetime({ offset: true }).transform(value => new Date(value)),
  audiences: z.array(z.object({ type: z.enum(["ROLE", "SITE", "DEPARTMENT"]), id: z.uuid() }).strict()).min(1).max(MAX_DISTRIBUTION_AUDIENCES),
};
const schema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("PREVIEW"), ...command }).strict(),
  z.object({ operation: z.literal("ASSIGN"), ...command, submissionId: z.uuid(), previewDigest: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
]);
function reply(data: object, status = 200) { return NextResponse.json(data, { status, headers }); }
function failure(error: unknown) {
  if (error instanceof AuthenticationRequiredError) return reply({ error: "Authentication required" }, 401);
  if (error instanceof AudienceDistributionConflictError) return reply({ error: error.message }, 409);
  if (error instanceof AudienceDistributionValidationError) return reply({ error: error.message }, 422);
  if (error instanceof z.ZodError) return reply({ error: "The acknowledgment distribution request is invalid." }, 422);
  if (error instanceof Error && error.message === "Access denied") return reply({ error: "Access denied" }, 403);
  return reply({ error: "Unable to process acknowledgment distribution." }, 500);
}
export async function GET(request: NextRequest) {
  try {
    const context = await authenticateRequest(request);
    return reply({ data: await service.listOptions(context) });
  } catch (error) { return failure(error); }
}
export async function POST(request: NextRequest) {
  try {
    if (!isSameOriginBrowserMutation(request)) return reply({ error: "Invalid request origin" }, 403);
    const context = await authenticateRequest(request);
    const input = schema.parse(await request.json().catch(() => null));
    const scoped = { ...input, organizationId: context.organizationId };
    const data = input.operation === "PREVIEW" ? await service.preview(context, scoped)
      : await service.assign(context, { ...input, organizationId: context.organizationId });
    return reply({ data });
  } catch (error) { return failure(error); }
}
