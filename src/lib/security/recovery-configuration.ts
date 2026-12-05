import { createRecoveryHandler } from "./password-recovery-handler";
import { createRecoveryEmailDelivery } from "./recovery-email";
import { createResendTransport } from "./resend-transport";
import { allowRecoveryRequest } from "./recovery-rate-limit";

export function configuredRecovery(input: {
  env: Readonly<Record<string, string | undefined>>;
  trustedClientKey: string | null;
  isVerifiedRecoveryAddress: (email: string) => Promise<boolean>;
  reportFailure: (operation: "request" | "complete") => void;
}) {
  const { env, trustedClientKey } = input;
  const { RECOVERY_ENABLED, RECOVERY_PUBLIC_ORIGIN, RECOVERY_RATE_LIMIT_SECRET,
    RESEND_API_KEY, RECOVERY_EMAIL_FROM, RECOVERY_RECIPIENT_MODE,
    RECOVERY_ALLOWED_RECIPIENTS } = env;
  if (RECOVERY_ENABLED !== "true" || !trustedClientKey ||
      !RECOVERY_PUBLIC_ORIGIN || !RECOVERY_RATE_LIMIT_SECRET ||
      RECOVERY_RATE_LIMIT_SECRET.length < 32 || !RESEND_API_KEY || !RECOVERY_EMAIL_FROM ||
      (RECOVERY_RECIPIENT_MODE !== "restricted" && RECOVERY_RECIPIENT_MODE !== "verified")) {
    return createRecoveryHandler(null);
  }
  const allowedRecipients = RECOVERY_RECIPIENT_MODE === "restricted"
    ? (RECOVERY_ALLOWED_RECIPIENTS ?? "").split(",").map(x => x.trim()).filter(Boolean)
    : undefined;
  if (allowedRecipients?.length === 0) return createRecoveryHandler(null);
  try {
    const transport = createResendTransport({ apiKey: RESEND_API_KEY, from: RECOVERY_EMAIL_FROM, allowedRecipients });
    const deliver = createRecoveryEmailDelivery({
      publicOrigin: RECOVERY_PUBLIC_ORIGIN, transport,
      isVerifiedRecoveryAddress: input.isVerifiedRecoveryAddress,
    });
    return createRecoveryHandler({
      allow: operation => allowRecoveryRequest({ operation, trustedClientKey, secret: RECOVERY_RATE_LIMIT_SECRET }),
      deliver, reportFailure: input.reportFailure,
    });
  } catch {
    return createRecoveryHandler(null);
  }
}

export function restrictedAdministratorDelivery(env: Readonly<Record<string, string | undefined>>) {
  if (env.RECOVERY_ENABLED !== "true" || env.RECOVERY_INGRESS_VERIFIED !== "true" ||
      env.RECOVERY_RECIPIENT_MODE !== "restricted" || !env.RESEND_API_KEY ||
      !env.RECOVERY_EMAIL_FROM || !env.RECOVERY_PUBLIC_ORIGIN) return null;
  const allowedRecipients = (env.RECOVERY_ALLOWED_RECIPIENTS ?? "").split(",").map(x => x.trim().toLowerCase()).filter(Boolean);
  if (!allowedRecipients.length) return null;
  const transport = createResendTransport({ apiKey: env.RESEND_API_KEY, from: env.RECOVERY_EMAIL_FROM, allowedRecipients });
  return createRecoveryEmailDelivery({ publicOrigin: env.RECOVERY_PUBLIC_ORIGIN, transport,
    isVerifiedRecoveryAddress: async email => allowedRecipients.includes(email.toLowerCase()) });
}
