import { z } from "zod";
import { isoInstant, paymentAmount, paymentCurrency, paymentUuid, providerIdentifier, providerName, type HostedSandboxConnection } from "./hosted-payment-connection";
import { validateHostedSandboxSession, type HostedCheckoutPlan, type HostedSandboxSession } from "./hosted-payment-checkout";

export type HostedSandboxLookupTarget = Readonly<{
  provider: string; providerAccountId: string; requestId: string; providerIdempotencyKey: string; amountCents: number; currency: string;
}>;

/** An official adapter must authenticate the lookup by the original idempotency key and
 * request, and normalize its provider response. It may NOT create, cancel or charge. */
export interface HostedSandboxRecoveryAdapter {
  lookupExisting(target: HostedSandboxLookupTarget, reservedAt?: string): Promise<unknown>;
}

const binding = {
  provider: providerName, providerAccountId: providerIdentifier, requestId: paymentUuid,
  providerIdempotencyKey: z.string().regex(/^[0-9a-f]{64}$/), amountCents: paymentAmount, currency: paymentCurrency,
};
const response = z.discriminatedUnion("status", [
  z.object({ ...binding, status: z.literal("OPEN"), session: z.unknown() }).strict(),
  z.object({ ...binding, status: z.literal("EXPIRED"), providerPaymentId: providerIdentifier, terminalUnpaid:z.literal(true).optional() }).strict(),
  z.object({ ...binding, status: z.enum(["PENDING","SETTLED","FAILED","REVERSED"]), providerPaymentId: providerIdentifier }).strict(),
  z.object({ ...binding, status: z.enum(["NOT_FOUND","UNKNOWN"]) }).strict(),
]);
export type RecoveryObservation =
  | { status: "OPEN"; session: HostedSandboxSession }
  | { status: "EXPIRED"; providerPaymentId:string; terminalUnpaid?:true }
  | { status: "PENDING" | "SETTLED" | "FAILED" | "REVERSED"; providerPaymentId: string }
  | { status: "NOT_FOUND" | "UNKNOWN" | "INVALID" | "UNAVAILABLE" };
export type RecoveryDecision = "KEEP_HELD" | "RESUME_EXISTING";

export function recoveryTarget(plan: HostedCheckoutPlan, requestId: string): HostedSandboxLookupTarget {
  return Object.freeze({ provider: plan.provider, providerAccountId: plan.providerAccountId, requestId, providerIdempotencyKey: plan.providerIdempotencyKey, amountCents: plan.amountCents, currency: plan.currency });
}

export function classifyRecoveryLookup(connection: HostedSandboxConnection, plan: HostedCheckoutPlan, requestId: string, value: unknown, now: string): RecoveryObservation {
  const parsed = response.safeParse(value);
  if (!parsed.success || !isoInstant.safeParse(now).success) return { status: "INVALID" };
  const result = parsed.data, target = recoveryTarget(plan,requestId);
  if (result.provider !== target.provider || result.providerAccountId !== target.providerAccountId || result.requestId !== target.requestId
    || result.providerIdempotencyKey !== target.providerIdempotencyKey || result.amountCents !== target.amountCents || result.currency !== target.currency) return { status: "INVALID" };
  if (result.status === "OPEN") {
    const session = validateHostedSandboxSession(connection,plan,requestId,result.session,now);
    return session ? {status:"OPEN",session} : {status:"INVALID"};
  }
  if(result.status==="EXPIRED"&&result.terminalUnpaid){
    if(target.provider!=="stripe"||!/^cs_test_[A-Za-z0-9]{1,180}$/.test(result.providerPaymentId))return {status:"INVALID"};
    return {status:"EXPIRED",providerPaymentId:result.providerPaymentId,terminalUnpaid:true};
  }
  if ("providerPaymentId" in result) return { status:result.status, providerPaymentId:result.providerPaymentId };
  return { status:result.status };
}

// Explicit canonical fields; no raw provider response is retained, and the URL is only
// included in a digest preimage and encrypted storage, never review/read output.
export function recoveryEvidenceFields(target: HostedSandboxLookupTarget, observation: RecoveryObservation) {
  return JSON.stringify(["hosted-sandbox-recovery-v1", target.provider,target.providerAccountId,target.requestId,target.providerIdempotencyKey,target.amountCents,target.currency,
    observation.status, ...(observation.status === "OPEN" ? [observation.session.providerSessionId,observation.session.providerPaymentId,observation.session.expiresAt,observation.session.checkoutUrl]
      : "providerPaymentId" in observation ? [observation.providerPaymentId] : []), ...(observation.status==="EXPIRED"&&observation.terminalUnpaid?["TERMINAL_UNPAID_V1"]:[])]);
}
