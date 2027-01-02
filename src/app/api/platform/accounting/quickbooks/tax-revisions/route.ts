import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { readQuickBooksTaxRevisions, recordQuickBooksTaxRevision } from "@/lib/platform/quickbooks-tax-revisions";
const headers = { "Cache-Control": "private, no-store" };
export async function GET(request: NextRequest) {
  try {
    const context = await authenticatePlatformRequest(request);
    const connectionId = z.string().uuid().parse(request.nextUrl.searchParams.get("connectionId"));
    return NextResponse.json({ data: await readQuickBooksTaxRevisions(context, connectionId) }, { headers });
  } catch (error) { return respondSubscriptionError(error); }
}
export async function POST(request: NextRequest) {
  try {
    const context = await authenticatePlatformRequest(request);
    if (process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED !== "true" ||
        request.headers.get("origin") !== new URL(process.env.QBO_SANDBOX_REDIRECT_URI ?? "").origin) {
      return NextResponse.json({ error: "Sandbox configuration unavailable" }, { status: 403, headers });
    }
    return NextResponse.json({ data: await recordQuickBooksTaxRevision(context, await request.json()) }, { status: 201, headers });
  } catch (error) { return respondSubscriptionError(error); }
}
