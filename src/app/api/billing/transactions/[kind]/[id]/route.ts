import { NextResponse, type NextRequest } from "next/server";
import { ZodError } from "zod";
import { ClientBillingAccessDenied, withClientBillingScope } from "@/lib/billing/client-authorization";
import { readClientSettlementDetail, settlementDetailInput } from "@/lib/billing/client-financial-document";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: Promise<{ kind: string; id: string }> }) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    if (request.nextUrl.searchParams.size) return NextResponse.json({ error: "Unexpected transaction query" }, { status: 400, headers });
    const input = settlementDetailInput.parse(await params);
    const detail = await withClientBillingScope(request, "billing.read", (tx, scope) =>
      readClientSettlementDetail(tx, scope.customerAccountId, input));
    return detail
      ? NextResponse.json({ data: detail }, { headers })
      : NextResponse.json({ error: "Transaction not found" }, { status: 404, headers });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: "Authentication required" }, { status: 401, headers });
    if (error instanceof ClientBillingAccessDenied) return NextResponse.json({ error: "Billing access denied" }, { status: 403, headers });
    if (error instanceof ZodError) return NextResponse.json({ error: "Invalid transaction identifier" }, { status: 400, headers });
    return NextResponse.json({ error: "Transaction unavailable" }, { status: 500, headers });
  }
}
