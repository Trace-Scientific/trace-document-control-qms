import { NextRequest } from "next/server";
import { handleRecoveryRoute } from "@/lib/security/recovery-route";

export const runtime = "nodejs";
export async function POST(request: NextRequest) {
  return handleRecoveryRoute(request, "complete");
}
