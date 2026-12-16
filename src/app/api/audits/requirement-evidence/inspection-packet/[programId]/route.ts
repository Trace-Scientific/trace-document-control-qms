import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { exportAccreditationInspectionPacket, InspectionPacketError } from "@/lib/audits/accreditation-inspection-packet";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

function fail(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ programId: string }> }) {
  try {
    if (request.headers.get("origin") !== request.nextUrl.origin) return fail("Invalid origin.", 403);
    const context = await authenticateRequest(request);
    const programId = z.uuid().parse((await params).programId);
    const packet = await exportAccreditationInspectionPacket(context, programId, request.signal);
    if (!packet) return fail("Accreditation program not found.", 404);
    return new NextResponse(packet.bytes, { headers: {
      ...headers, "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${packet.filename}"`,
      "Content-Length": String(packet.bytes.length),
    } });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return fail("Authentication required.", 401);
    if (error instanceof Error && error.message === "Access denied") return fail("Access denied.", 403);
    if (error instanceof z.ZodError) return fail("Invalid accreditation program.", 400);
    if (error instanceof InspectionPacketError) return fail(error.message, error.status);
    console.error("Accreditation inspection packet failed", error);
    return fail("Unable to prepare the inspection packet.", 500);
  }
}
