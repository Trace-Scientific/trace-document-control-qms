import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { issueAdministratorRecovery } from "@/lib/security/admin-password-recovery";
import { restrictedAdministratorDelivery } from "@/lib/security/recovery-configuration";
import { recoveryClientKey } from "@/lib/security/recovery-client";
import { allowRecoveryRequest } from "@/lib/security/recovery-rate-limit";
const schema = z.object({ userId: z.string().uuid(), expectedEmail: z.string().email().max(254), reason: z.string().trim().min(10).max(500) });
const headers = { "Cache-Control": "private, no-store" };
export async function POST(request: NextRequest) {
  try {
    const context = await authenticateRequest(request);
    const parsed = schema.safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({ error: "Invalid recovery request" }, { status: 400, headers });
    const deliver = restrictedAdministratorDelivery(process.env);
    const trustedClientKey = recoveryClientKey(request.headers, process.env.RECOVERY_TRUSTED_CLIENT_HEADER);
    const secret = process.env.RECOVERY_RATE_LIMIT_SECRET;
    if (!deliver || !trustedClientKey || !secret || secret.length < 32) return NextResponse.json({ error: "Recovery unavailable" }, { status: 503, headers });
    if (!await allowRecoveryRequest({ operation: "request", trustedClientKey, secret })) return NextResponse.json({ error: "Recovery limit reached" }, { status: 429, headers });
    const recovery = await issueAdministratorRecovery(context, parsed.data);
    await deliver(recovery);
    return NextResponse.json({ message: "Recovery instructions submitted for delivery." }, { status: 202, headers });
  } catch (error) {
    const status = error instanceof AuthenticationRequiredError ? 401 : error instanceof Error && error.message === "Access denied" ? 403 : 500;
    return NextResponse.json({ error: "Recovery request could not be completed" }, { status, headers });
  }
}
