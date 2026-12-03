import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { listStockHistory } from "@/lib/inventory/stock-history";
import { stockHistoryFiltersSchema } from "@/lib/inventory/stock-history-filters";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";

const locationSchema = z.object({ materialLotId: z.uuid(), siteId: z.uuid().nullable(), departmentId: z.uuid().nullable() });

export async function GET(request: NextRequest, { params }: { params: Promise<{ lotId: string }> }) {
  try {
    const context = await authenticateRequest(request);
    const { lotId } = await params;
    const scope = locationSchema.safeParse({
      materialLotId: lotId,
      siteId: request.nextUrl.searchParams.get("siteId"),
      departmentId: request.nextUrl.searchParams.get("departmentId"),
    });
    if (!scope.success) return NextResponse.json({ error: "Invalid lot or stock location." }, { status: 422 });
    const cursor = z.uuid().nullable().safeParse(request.nextUrl.searchParams.get("before"));
    if (!cursor.success) return NextResponse.json({ error: "Invalid stock history cursor." }, { status: 422 });
    const filters = stockHistoryFiltersSchema.safeParse({
      type: request.nextUrl.searchParams.get("type") ?? undefined,
      from: request.nextUrl.searchParams.get("from") ?? undefined,
      through: request.nextUrl.searchParams.get("through") ?? undefined,
    });
    if (!filters.success) return NextResponse.json({ error: "Invalid stock history filters." }, { status: 422 });
    const data = await listStockHistory(context, scope.data, cursor.data ?? undefined, filters.data);
    return NextResponse.json({ data }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    if (error instanceof Error && error.message === "Access denied") return NextResponse.json({ error: "Access denied" }, { status: 403 });
    return NextResponse.json({ error: "Unable to load stock history." }, { status: 500 });
  }
}
