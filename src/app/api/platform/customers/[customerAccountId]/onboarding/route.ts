import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { respondCustomerAccountError } from "@/lib/platform/customer-account-api";
import { CustomerAccountService } from "@/lib/platform/customer-accounts";

const service = new CustomerAccountService();

export async function GET(request: NextRequest, { params }: { params: Promise<{ customerAccountId: string }> }) {
  try {
    const context = await authenticatePlatformRequest(request);
    const id = z.string().uuid().parse((await params).customerAccountId);
    return NextResponse.json({ data: await service.getOnboardingProgress(context, id) }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return respondCustomerAccountError(error);
  }
}
