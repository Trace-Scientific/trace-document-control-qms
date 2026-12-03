import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { listInventoryLabelHistory } from "@/lib/inventory/inventory-label-history";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";

export async function GET(request: NextRequest, { params }: { params: Promise<{ lotId: string }> }) {
  try {
    const context = await authenticateRequest(request);
    const lotId = z.uuid().parse((await params).lotId);
    const before = z.uuid().nullable().parse(request.nextUrl.searchParams.get("before"));
    const data = await listInventoryLabelHistory(context, lotId, before ?? undefined);
    return NextResponse.json({ data }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Invalid lot or label history cursor." }, { status: 422 });
    if (error instanceof Error && error.message === "Access denied") return NextResponse.json({ error: "Access denied." }, { status: 403 });
    return NextResponse.json({ error: "Label history could not be loaded." }, { status: 500 });
  }
}
