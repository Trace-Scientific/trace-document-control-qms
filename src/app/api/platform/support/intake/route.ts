import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticatePlatformRequest, PlatformAuthenticationRequiredError } from "@/lib/platform/authenticated-request";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { PlatformAuthorizationError } from "@/lib/platform/authorization";
import { HelpSupportQueueConflictError, HelpSupportQueueService, HelpSupportQueueValidationError } from "@/lib/platform/help-support-queue";

const service = new HelpSupportQueueService();
const statusSchema = z.enum(["OPEN","ACKNOWLEDGED","CLOSED"]);
const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("RESOLVE_BILLING"), message: z.string().trim().min(1).max(1500) }),
  z.object({ action: z.literal("ACKNOWLEDGE"), reason: z.string().min(1).max(1000) }),
  z.object({ action: z.literal("CLOSE"), reason: z.string().min(1).max(1000) }),
  z.object({
    action: z.literal("ASSIGN"),
    assignedToIdentityId: z.string().uuid(),
    expectedAssignmentRevision: z.number().int().nonnegative().optional(),
    responseDueAt: z.string().datetime().nullable().optional(),
    closureDueAt: z.string().datetime().nullable().optional(),
    reason: z.string().min(1).max(1000),
  }),
  z.object({ action: z.literal("CREATE_SUPPORT_CASE"), reason: z.string().min(1).max(1000) }),
]);

export async function GET(request: NextRequest) {
  const headers = { "Cache-Control": "no-store" };
  try {
    const context = await authenticatePlatformRequest(request);
    const url = new URL(request.url);
    const view = url.searchParams.get("view");
    if (view === "billing-customer") {
      const requestId = z.string().uuid().parse(url.searchParams.get("id"));
      const data = await service.resolveBillingCustomer(context, requestId);
      const billingHeaders = { "Cache-Control": "private, no-store" };
      return data ? NextResponse.json({ data }, { headers: billingHeaders }) : NextResponse.json({
        error: "No linked customer billing account was found for this request.",
      }, { status: 404, headers: billingHeaders });
    }
    if (view === "owners" || view === "billing-owners") {
      return NextResponse.json({ data: await service.listAssignableOwners(context, view === "billing-owners") }, { headers });
    }
    const raw = url.searchParams.get("status");
    const status = raw ? statusSchema.parse(raw) : undefined;
    return NextResponse.json({ data: await service.list(context, status) }, { headers });
  } catch (error) {
    if (error instanceof PlatformAuthenticationRequiredError) return NextResponse.json({ error: "Platform authentication required" }, { status: 401, headers });
    if (error instanceof PlatformAuthorizationError) return NextResponse.json({ error: "Platform access denied" }, { status: 403, headers });
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Invalid support queue filter" }, { status: 400, headers });
    return NextResponse.json({ error: "Support intake queue could not be loaded" }, { status: 500, headers });
  }
}

export async function POST(request: NextRequest) {
  try {
    const context = await authenticatePlatformRequest(request);
    const requestId = new URL(request.url).searchParams.get("id");
    if (!requestId || !z.string().uuid().safeParse(requestId).success) return NextResponse.json({ error: "Valid support request id is required" }, { status: 400 });
    const input = actionSchema.parse(await request.json());
    if (input.action === "RESOLVE_BILLING") {
      if (!isSameOriginBrowserMutation(request)) return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
      await service.close(context, requestId, "Publish customer billing resolution", input.message);
      return NextResponse.json({ data: { ok: true } });
    }
    if (input.action === "ACKNOWLEDGE") {
      await service.acknowledge(context, requestId, input.reason);
      return NextResponse.json({ data: { ok: true } });
    }
    if (input.action === "CLOSE") {
      await service.close(context, requestId, input.reason);
      return NextResponse.json({ data: { ok: true } });
    }
    if (input.action === "ASSIGN") {
      if (!isSameOriginBrowserMutation(request)) return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
      await service.assign(context, requestId, input);
      return NextResponse.json({ data: { ok: true } });
    }
    return NextResponse.json({ data: await service.createLinkedSupportCase(context, requestId, input.reason) }, { status: 201 });
  } catch (error) {
    if (error instanceof PlatformAuthenticationRequiredError) return NextResponse.json({ error: "Platform authentication required" }, { status: 401 });
    if (error instanceof PlatformAuthorizationError) return NextResponse.json({ error: "Platform access denied" }, { status: 403 });
    if (error instanceof z.ZodError || error instanceof HelpSupportQueueValidationError) return NextResponse.json({ error: "Support queue action validation failed" }, { status: 400 });
    if (error instanceof HelpSupportQueueConflictError) return NextResponse.json({ error: error.message }, { status: 409 });
    return NextResponse.json({ error: "Support queue action failed" }, { status: 500 });
  }
}
