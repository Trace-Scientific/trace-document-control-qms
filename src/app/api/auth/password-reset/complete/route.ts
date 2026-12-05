import { NextResponse } from "next/server";
import { createRecoveryHandler } from "@/lib/security/password-recovery-handler";

export const runtime = "nodejs";

// Intentionally disabled until verified recipient eligibility, trusted client
// identification, shared throttling and email configuration are integrated.
export async function POST() {
  const result = await createRecoveryHandler(null).complete(null);
  return NextResponse.json({ message: result.message }, {
    status: result.status,
    headers: { "Cache-Control": "no-store" },
  });
}
