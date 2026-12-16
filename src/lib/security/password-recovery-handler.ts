import { z } from "zod";
import { issueAccountRecovery } from "./password-reset-request";
import { completePasswordReset } from "./password-reset-service";

const requestSchema = z.object({
  organizationCode: z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9-]{2,49}$/),
  email: z.string().trim().toLowerCase().email().max(254),
});
const completionSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  password: z.string().min(12).max(1024),
});
export const RECOVERY_ACKNOWLEDGMENT = "If the account is eligible, password recovery instructions will be sent.";

export interface RecoveryDependencies {
  // Must enforce distributed abuse limits using trusted request metadata.
  allow: (operation: "request" | "complete") => Promise<boolean>;
  // Must check a verified recovery address before sending any secret.
  deliver: (message: { email: string; token: string; expiresAt: Date }) => Promise<void>;
  // Must not log secrets, request bodies, or recipient addresses.
  reportFailure: (operation: "request" | "complete") => void;
}

// No public route should construct these dependencies until delivery and abuse
// controls have been verified. Null configuration always fails closed.
export function createRecoveryHandler(deps: RecoveryDependencies | null) {
  return {
    async request(body: unknown) {
      if (!deps) return { status: 503, message: "Password recovery is unavailable." };
      const parsed = requestSchema.safeParse(body);
      try {
        if (await deps.allow("request") && parsed.success) {
          const recovery = await issueAccountRecovery(parsed.data);
          if (recovery) await deps.deliver(recovery);
        }
      } catch {
        deps.reportFailure("request");
      }
      return { status: 202, message: RECOVERY_ACKNOWLEDGMENT };
    },
    async complete(body: unknown) {
      if (!deps) return { status: 503, message: "Password recovery is unavailable." };
      const parsed = completionSchema.safeParse(body);
      try {
        if (await deps.allow("complete") && parsed.success && await completePasswordReset(parsed.data)) {
          return { status: 200, message: "Password updated. Please sign in again." };
        }
      } catch {
        deps.reportFailure("complete");
      }
      return { status: 400, message: "Password reset could not be completed. Request a new link or contact your administrator." };
    },
  };
}
