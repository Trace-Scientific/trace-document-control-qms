import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { administerRecoveryEmail } from "@/lib/security/recovery-administration";

const schema = z.object({
  userId: z.string().uuid(),
  action: z.enum(["verify", "revoke"]),
  expectedEmail: z.string().email().max(254),
  reason: z.string().trim().min(10).max(500),
});
const headers = { "Cache-Control": "private, no-store" };
export async function POST(request: NextRequest) {
  try {
    const context = await authenticateRequest(request);
    const parsed = schema.safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({ error: "Invalid recovery action" }, { status: 400, headers });
    const data = await administerRecoveryEmail(context, parsed.data);
    return NextResponse.json({ data }, { headers });
  } catch (error) {
    const status = error instanceof AuthenticationRequiredError ? 401 : error instanceof Error && error.message === "Access denied" ? 403 : 500;
    return NextResponse.json({ error: "Recovery administration could not be completed" }, { status, headers });
  }
}
