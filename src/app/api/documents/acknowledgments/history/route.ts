import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { requireAuthorization } from "@/lib/security/authorization";

const PAGE_SIZE = 100;
const uuid = z.string().uuid();

export async function GET(request: NextRequest) {
  try {
    const context = await authenticateRequest(request);
    const organizationId = uuid.parse(request.nextUrl.searchParams.get("organizationId"));
    requireAuthorization(context, { organizationId, permission: "document.acknowledge" });
    const cursor = uuid.optional().parse(request.nextUrl.searchParams.get("cursor") ?? undefined);
    const scope = {
      organizationId,
      assignment: { organizationId, assignedToUserId: context.userId, status: "COMPLETED" as const },
    };
    const boundary = cursor ? await db.acknowledgmentCompletion.findFirst({
      where: { ...scope, id: cursor },
      select: { id: true, completedAt: true },
    }) : null;
    if (cursor && !boundary) {
      return NextResponse.json({ error: "Invalid history cursor" }, { status: 422 });
    }
    const rows = await db.acknowledgmentCompletion.findMany({
      where: {
        ...scope,
        ...(boundary ? { OR: [
          { completedAt: { lt: boundary.completedAt } },
          { completedAt: boundary.completedAt, id: { lt: boundary.id } },
        ] } : {}),
      },
      select: { id: true, completedAt: true, assignment: { select: {
        document: { select: { documentNumber: true, title: true } },
        documentVersion: { select: { revisionLabel: true } },
      } } },
      orderBy: [{ completedAt: "desc" }, { id: "desc" }],
      take: PAGE_SIZE + 1,
    });
    const page = rows.slice(0, PAGE_SIZE);
    return NextResponse.json({ data: page.map(row => ({
      completionId: row.id, completedAt: row.completedAt,
      documentNumber: row.assignment.document.documentNumber,
      title: row.assignment.document.title,
      revisionLabel: row.assignment.documentVersion.revisionLabel,
    })), nextCursor: rows.length > PAGE_SIZE ? page[PAGE_SIZE - 1].id : null }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Invalid request" }, { status: 422 });
    if (error instanceof Error && error.message === "Access denied") return NextResponse.json({ error: "Access denied" }, { status: 403 });
    return NextResponse.json({ error: "Unable to load acknowledgment history" }, { status: 500 });
  }
}
