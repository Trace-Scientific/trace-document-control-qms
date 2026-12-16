import { NextRequest, NextResponse } from "next/server";
import { configuredRecovery } from "./recovery-configuration";
import { recoveryClientKey } from "./recovery-client";

export async function handleRecoveryRoute(request: NextRequest, operation: "request" | "complete") {
  // Production activation requires a separate reviewed change. Restricted
  // recipients must also pass exact-account verification during token issuance.
  const enabled = process.env.RECOVERY_INGRESS_VERIFIED === "true" &&
    process.env.RECOVERY_RECIPIENT_MODE === "restricted";
  const env = enabled ? process.env : { RECOVERY_ENABLED: "false" };
  const handler = configuredRecovery({
    env,
    trustedClientKey: recoveryClientKey(request.headers, process.env.RECOVERY_TRUSTED_CLIENT_HEADER),
    isVerifiedRecoveryAddress: async email =>
      (process.env.RECOVERY_ALLOWED_RECIPIENTS ?? "").split(",").some(value => value.trim().toLowerCase() === email.toLowerCase()),
    reportFailure: operation => console.warn("Recovery operation failed", operation),
  });
  let body: unknown = null;
  if (request.headers.get("content-type")?.split(";")[0].trim() === "application/json") {
    try {
      const reader = request.body?.getReader();
      if (reader) {
        const decoder = new TextDecoder();
        let raw = "";
        let bytes = 0;
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) { raw += decoder.decode(); body = JSON.parse(raw); break; }
          bytes += chunk.value.byteLength;
          if (bytes > 8192) { await reader.cancel(); break; }
          raw += decoder.decode(chunk.value, { stream: true });
        }
      }
    } catch { body = null; }
  }
  const result = await handler[operation](body);
  return NextResponse.json({ message: result.message }, {
    status: result.status, headers: { "Cache-Control": "no-store" },
  });
}
