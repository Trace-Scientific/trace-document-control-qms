import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { SubscriptionCatalogService } from "@/lib/platform/subscriptions";

const headers = { "Cache-Control": "private, no-store" };
const schema = z.object({
  amendmentId: z.string().uuid(),
  reason: z.string().trim().min(1).max(1000),
}).strict();
const subscriptions = new SubscriptionCatalogService();

export async function POST(request: NextRequest, { params }: { params: Promise<{ subscriptionId: string }> }) {
  try {
    const context = await authenticatePlatformRequest(request);
    if (request.headers.get("origin") !== request.nextUrl.origin) {
      return NextResponse.json({ error: "Invalid origin" }, { status: 403, headers });
    }
    const subscriptionId = z.string().uuid().parse((await params).subscriptionId);
    const input = schema.parse(await request.json().catch(() => null));
    const data = await subscriptions.cancelSeatAmendment(context, { subscriptionId, ...input });
    return NextResponse.json({ data }, { headers });
  } catch (error) {
    return respondSubscriptionError(error);
  }
}
