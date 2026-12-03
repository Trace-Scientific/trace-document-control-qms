import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { inventoryLabelPrintCsp, renderInventoryLabelPrint } from "@/lib/inventory/inventory-label-print";
import type { IssuedInventoryLabel } from "@/lib/inventory/inventory-workspace";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { requireAuthorization } from "@/lib/security/authorization";

const identifiers = z.object({ lotId: z.uuid(), issueId: z.uuid() });

export async function GET(request: NextRequest, { params }: { params: Promise<{ lotId: string; issueId: string }> }) {
  try {
    const context = await authenticateRequest(request);
    const { organizationId, userId } = context;
    requireAuthorization(context, { organizationId, permission: "inventory.manage" });
    const { lotId, issueId } = identifiers.parse(await params);
    const [issue] = await db.$queryRaw<Array<Omit<IssuedInventoryLabel, "issuedAt"> & { issuedAt: Date }>>`
      SELECT id, "issuedAt", "labelPayload" FROM "InventoryLabelIssue"
      WHERE "organizationId" = ${organizationId}::uuid AND "materialLotId" = ${lotId}::uuid AND id = ${issueId}::uuid
    `;
    if (!issue) return NextResponse.json({ error: "Issued label not found for this lot." }, { status: 404 });

    const html = await renderInventoryLabelPrint({ ...issue, issuedAt: issue.issuedAt.toISOString() });
    await db.auditEvent.create({ data: {
      organizationId, actorUserId: userId, action: "INVENTORY_LABEL_PRINT_VIEW_OPENED",
      entityType: "MaterialLot", entityId: lotId, metadata: { labelIssueId: issueId },
    } });
    return new NextResponse(html, { headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": inventoryLabelPrintCsp,
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    } });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    if (error instanceof Error && error.message === "Access denied") return NextResponse.json({ error: "Access denied." }, { status: 403 });
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Invalid lot or label identifier." }, { status: 422 });
    return NextResponse.json({ error: "Unable to open the issued label." }, { status: 500 });
  }
}
