import { createHash } from "node:crypto";
import { z } from "zod";
import { hostedSandboxConnection, isoInstant, paymentUuid, providerIdentifier, providerName } from "./hosted-payment-connection";
import { settlementEvent, settlementMismatches, settlementTransition, type ExpectedSettlement, type SettlementEvent } from "./payment-reconciliation";

export const MAX_SANDBOX_WEBHOOK_BYTES = 256 * 1024;
const verifiedDeliverySchema = z.object({ provider: providerName, providerAccountId: providerIdentifier, signedAt: isoInstant, event: settlementEvent.extend({ providerAccountId: providerIdentifier, providerPaymentId: providerIdentifier, providerEventId: providerIdentifier, requestId: paymentUuid }).strict() }).strict();

export interface HostedSandboxWebhookAdapter {
  // A provider-specific adapter must authenticate the exact raw bytes, signature headers,
  // signed timestamp, and sandbox merchant context BEFORE parsing or normalizing.
  // Null means unauthenticated; never implement this as a client-supplied verified flag.
  verifyAndNormalize(input: Readonly<{ provider: string; providerAccountId: string; rawBody: Uint8Array; signatureHeaders: Readonly<Record<string, string>>; now: string }>): Promise<unknown>;
}

export type VerifiedSettlementObservation = Readonly<{
  provider: string; providerAccountId: string; receivedAt: string; signedAt: string;
  rawBodySha256: string; eventFingerprint: string; event: Readonly<SettlementEvent>;
}>;
export type SettlementIntakeDecision = "DUPLICATE" | "EVENT_CONFLICT" | "UNBOUND" | "BINDING_MISMATCH" | "UNCHANGED" | "OUT_OF_ORDER" | "STATE_CONFLICT" | "WAIT" | "MATCHED_FOR_REVIEW" | "REVIEW";

export type SettlementIntakeContext = Readonly<{
  // Existing delivery found by provider + providerAccountId + providerEventId only.
  existing: { eventFingerprint: string; rawBodySha256: string } | null;
  // Expected binding retrieved by merchant and request; never use tenant identifiers from a webhook.
  expected: (ExpectedSettlement & { provider: string }) | null;
  previousStatus: SettlementEvent["status"] | undefined;
}>;

// Pure deterministic policy to run inside the intake store's atomic transaction.
export function decideVerifiedSettlement(observation: VerifiedSettlementObservation, context: SettlementIntakeContext): SettlementIntakeDecision {
  if (context.existing) return context.existing.eventFingerprint === observation.eventFingerprint && context.existing.rawBodySha256 === observation.rawBodySha256 ? "DUPLICATE" : "EVENT_CONFLICT";
  const expected = context.expected;
  if (!expected) return "UNBOUND";
  if (expected.provider !== observation.provider || expected.providerAccountId !== observation.providerAccountId || settlementMismatches(expected, observation.event).length > 0) return "BINDING_MISMATCH";
  const transition = settlementTransition(context.previousStatus, observation.event.status);
  if (transition === "UNCHANGED" || transition === "OUT_OF_ORDER") return transition;
  if (transition === "CONFLICT") return "STATE_CONFLICT";
  if (observation.event.status === "PENDING") return "WAIT";
  if (observation.event.status === "SETTLED") return "MATCHED_FOR_REVIEW";
  return "REVIEW";
}

export interface HostedSandboxWebhookStore {
  // Persist normalized evidence + hash, deduplicate and decide atomically. A conflicting
  // event ID must append quarantine evidence without replacing the original. Serialize by
  // merchant/payment binding to handle concurrent/out-of-order events. Do not post to ledger.
  // Advance prior status only on WAIT, MATCHED_FOR_REVIEW or REVIEW; never on a conflict.
  // The store must return only after durable commit, including duplicate/conflict decisions.
  recordVerified(observation: VerifiedSettlementObservation): Promise<SettlementIntakeDecision>;
}

export type WebhookIntakeResult = { kind: "RECORDED"; decision: SettlementIntakeDecision }
  | { kind: "DISABLED" | "INVALID_DELIVERY" | "UNAUTHENTICATED" | "INVALID_EVENT" | "RETRY_REQUIRED" };

function boundedHeaders(headers: Readonly<Record<string, string>>) {
  if (typeof headers !== "object" || headers === null || Array.isArray(headers)) return false;
  const entries = Object.entries(headers);
  return entries.length > 0 && entries.length <= 20 && new Set(entries.map(([key]) => key.toLowerCase())).size === entries.length && entries.every(([key, value]) => /^[a-z0-9-]{1,80}$/i.test(key) && typeof value === "string" && value.length > 0 && value.length <= 4096 && !/[\x00-\x08\x0a-\x1f\x7f]/.test(value));
}

// Not an HTTP route; future route must stream-enforce the byte cap and supply unmodified
// raw body and approved signature headers. Browser redirects never reach this boundary.
export async function intakeHostedSandboxWebhook(configuration: unknown, delivery: { rawBody: Uint8Array; signatureHeaders: Readonly<Record<string, string>> }, dependencies: {
  clock: () => Date; adapter: HostedSandboxWebhookAdapter; store: HostedSandboxWebhookStore;
}): Promise<WebhookIntakeResult> {
  const c = hostedSandboxConnection.safeParse(configuration);
  if (!c.success) return { kind: "DISABLED" };
  if (!(delivery.rawBody instanceof Uint8Array) || delivery.rawBody.byteLength === 0 || delivery.rawBody.byteLength > MAX_SANDBOX_WEBHOOK_BYTES || !boundedHeaders(delivery.signatureHeaders)) return { kind: "INVALID_DELIVERY" };
  // Isolate from mutable caller buffers, and hash exactly what is sent for verification.
  const rawBody = Uint8Array.from(delivery.rawBody);
  const rawBodySha256 = createHash("sha256").update(rawBody).digest("hex");
  let now: string;
  let verified: unknown;
  try {
    now = dependencies.clock().toISOString();
    verified = await dependencies.adapter.verifyAndNormalize({ provider: c.data.provider, providerAccountId: c.data.providerAccountId, rawBody, signatureHeaders: Object.freeze({ ...delivery.signatureHeaders }), now });
  } catch { return { kind: "RETRY_REQUIRED" }; }
  if (verified === null || verified === undefined) return { kind: "UNAUTHENTICATED" };
  // Disallow adapters that altered the raw evidence in place during authentication.
  if (createHash("sha256").update(rawBody).digest("hex") !== rawBodySha256) return { kind: "UNAUTHENTICATED" };
  const parsed = verifiedDeliverySchema.safeParse(verified);
  if (!parsed.success) return { kind: "INVALID_EVENT" };
  const v = parsed.data;
  const age = Date.parse(now) - Date.parse(v.signedAt);
  if (v.provider !== c.data.provider || v.providerAccountId !== c.data.providerAccountId || v.event.providerAccountId !== c.data.providerAccountId || age > c.data.maxWebhookAgeSeconds * 1000 || age < -30000) return { kind: "UNAUTHENTICATED" };
  const event = Object.freeze(v.event);
  const eventFingerprint = createHash("sha256").update(JSON.stringify(["settlement-observation-v1", v.provider, event.providerAccountId, event.providerPaymentId, event.providerEventId, event.requestId, event.amountCents, event.currency, event.status])).digest("hex");
  const observation = Object.freeze({ provider: v.provider, providerAccountId: v.providerAccountId, receivedAt: now, signedAt: v.signedAt, rawBodySha256, eventFingerprint, event });
  try {
    const decision = await dependencies.store.recordVerified(observation);
    return { kind: "RECORDED", decision };
  } catch { return { kind: "RETRY_REQUIRED" }; }
}
