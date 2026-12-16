import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { requirePlatformAuthorization } from "@/lib/platform/authorization";
import { readInvoiceBillingSchedule, readInvoiceTerms } from "@/lib/platform/invoice-billing-schedule";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { SubscriptionNotFoundError } from "@/lib/platform/subscriptions";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: Promise<{ subscriptionId: string }> }) {
  try {
    const context = await authenticatePlatformRequest(request);
    requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
    const id = z.string().uuid().parse((await params).subscriptionId);
    const data = await db.$transaction(async tx => {
      const terms = await readInvoiceTerms(tx, id);
      if (!terms) throw new SubscriptionNotFoundError();
      return readInvoiceBillingSchedule(tx, terms);
    }, { isolationLevel: "RepeatableRead" });
    return NextResponse.json({ data }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return respondSubscriptionError(error);
  }
}
