import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { InventoryService, InventoryValidationError } from "@/lib/inventory/inventory";
import { PrismaInventoryStore } from "@/lib/inventory/inventory-store";
import { listLotDispositionHistory } from "@/lib/inventory/lot-disposition-history";

const service = new InventoryService(new PrismaInventoryStore());
const schema = z.object({
  status: z.enum(["ACCEPTED", "QUARANTINED", "REJECTED", "EXPIRED", "RECALLED", "DEPLETED"]),
  reason: z.string().max(2000),
  acceptanceEvidenceFileId: z.uuid().optional(),
});

export async function GET(request: NextRequest, { params }: { params: Promise<{ lotId: string }> }) {
  try {
    const context = await authenticateRequest(request);
    const lotId = z.uuid().parse((await params).lotId);
    const before = z.uuid().nullable().parse(request.nextUrl.searchParams.get("before"));
    const data = await listLotDispositionHistory(context, lotId, before ?? undefined);
    return NextResponse.json({ data }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Invalid lot or history cursor" }, { status: 422 });
    if (error instanceof Error && error.message === "Access denied") return NextResponse.json({ error: "Access denied" }, { status: 403 });
    return NextResponse.json({ error: "Lot disposition history could not be loaded" }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ lotId: string }> }) {
  try {
    const context = await authenticateRequest(request);
    const { lotId } = await params;
    if (!z.uuid().safeParse(lotId).success) return NextResponse.json({ error: "Invalid lot identifier" }, { status: 422 });
    const input = schema.parse(await request.json());
    const data = await service.transitionLot(context, { organizationId: context.organizationId, lotId, ...input });
    return NextResponse.json({ data });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Invalid lot status request" }, { status: 422 });
    if (error instanceof InventoryValidationError) return NextResponse.json({ error: error.message }, { status: 409 });
    if (error instanceof Error && error.message === "Access denied") return NextResponse.json({ error: "Access denied" }, { status: 403 });
    return NextResponse.json({ error: "Material lot status operation failed" }, { status: 500 });
  }
}
