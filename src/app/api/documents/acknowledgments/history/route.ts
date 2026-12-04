import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { requireAuthorization } from "@/lib/security/authorization";

export async function GET(request: NextRequest) {
  try {
    const context = await authenticateRequest(request);
    const organizationId = z.string().uuid().parse(request.nextUrl.searchParams.get("organizationId"));
    requireAuthorization(context, { organizationId, permission: "document.acknowledge" });
    const rows = await db.acknowledgmentCompletion.findMany({
      where: { organizationId, assignment: { organizationId, assignedToUserId: context.userId, status: "COMPLETED" } },
      select: { id: true, completedAt: true, assignment: { select: {
        document: { select: { documentNumber: true, title: true } },
        documentVersion: { select: { revisionLabel: true } },
      } } },
      orderBy: [{ completedAt: "desc" }, { id: "desc" }],
      take: 100,
    });
    return NextResponse.json({ data: rows.map(row => ({
      completionId: row.id, completedAt: row.completedAt,
      documentNumber: row.assignment.document.documentNumber,
      title: row.assignment.document.title,
      revisionLabel: row.assignment.documentVersion.revisionLabel,
    })) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Invalid request" }, { status: 422 });
    if (error instanceof Error && error.message === "Access denied") return NextResponse.json({ error: "Access denied" }, { status: 403 });
    return NextResponse.json({ error: "Unable to load acknowledgment history" }, { status: 500 });
  }
}
