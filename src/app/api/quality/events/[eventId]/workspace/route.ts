import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { QualityEventWorkspaceService } from "@/lib/quality/event-workspace";
import { PrismaQualityEventWorkspaceStore } from "@/lib/quality/event-workspace-store";

const service = new QualityEventWorkspaceService(new PrismaQualityEventWorkspaceStore());
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };

export async function GET(request: NextRequest, { params }: { params: Promise<{ eventId: string }> }) {
  try {
    const context = await authenticateRequest(request);
    const eventId = z.uuid().parse((await params).eventId);
    const data = await service.read(context, eventId);
    return data ? NextResponse.json({ data }, { headers }) : NextResponse.json({ error: "Quality event not found" }, { status: 404, headers });
  } catch (error) {
    const status = error instanceof AuthenticationRequiredError ? 401 : error instanceof z.ZodError ? 422
      : error instanceof Error && error.message === "Access denied" ? 403 : 500;
    return NextResponse.json({ error: status === 401 ? "Authentication required" : status === 422 ? "Invalid quality event ID"
      : status === 403 ? "Access denied" : "Unable to load quality event workspace" }, { status, headers });
  }
}
