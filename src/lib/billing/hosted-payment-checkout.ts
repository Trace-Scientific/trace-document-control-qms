import { createHash } from "node:crypto";
import { z } from "zod";
import { paymentIntentInput } from "./payment-intent-input";
import { checkoutAddressAllowed, hostedSandboxConnection, isoInstant, paymentAmount, paymentCurrency, paymentUuid, providerIdentifier, providerName, stripeSandboxSessionId, type HostedSandboxConnection } from "./hosted-payment-connection";

const scopeSchema = z.object({ customerAccountId: paymentUuid, userId: paymentUuid }).strict();
const invoiceSchema = z.object({
  id: paymentUuid, customerAccountId: paymentUuid,
  // Fingerprint/version of the server-side ledger snapshot, not a browser value.
  revision: providerIdentifier,
  status: z.enum(["OPEN", "PARTIAL", "OVERDUE", "PAID", "CREDITED", "SETTLED", "VOIDED", "NO_BALANCE"]),
  remainingCents: z.string().regex(/^(0|[1-9]\d{0,9})$/),
  currency: paymentCurrency,
}).strict();

export type HostedCheckoutScope = z.infer<typeof scopeSchema>;
export type HostedCheckoutInvoice = z.infer<typeof invoiceSchema>;
export type HostedCheckoutPlan = Readonly<{
  provider: string; providerAccountId: string; customerAccountId: string; userId: string;
  invoiceId: string; revision: string; amountCents: number; currency: string;
  idempotencyKey: string; fingerprint: string; providerIdempotencyKey: string;
}>;

const sha = (parts: readonly (string | number)[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");

export function planHostedSandboxCheckout(connection: HostedSandboxConnection, scope: HostedCheckoutScope, invoice: HostedCheckoutInvoice, idempotencyKey: string): HostedCheckoutPlan | null {
  const policy = hostedSandboxConnection.safeParse(connection);
  const actor = scopeSchema.safeParse(scope);
  const record = invoiceSchema.safeParse(invoice);
  const key = paymentUuid.safeParse(idempotencyKey);
  if (!policy.success || !actor.success || !record.success || !key.success) return null;
  const c = policy.data, a = actor.data, i = record.data;
  if (a.customerAccountId !== i.customerAccountId || !["OPEN", "PARTIAL", "OVERDUE"].includes(i.status)) return null;
  const amount = Number(i.remainingCents);
  if (!paymentAmount.safeParse(amount).success || amount > c.maxAmountCents || !c.currencies.includes(i.currency)) return null;
  return Object.freeze({
    provider: c.provider, providerAccountId: c.providerAccountId, customerAccountId: a.customerAccountId,
    userId: a.userId, invoiceId: i.id, revision: i.revision, amountCents: amount, currency: i.currency,
    idempotencyKey: key.data,
    fingerprint: sha(["hosted-checkout-plan-v1", c.provider, c.providerAccountId, a.customerAccountId, a.userId, i.id, i.revision, i.status, amount, i.currency, key.data]),
    // A changed payload must never receive a new provider key for the same merchant/account client key.
    providerIdempotencyKey: sha(["hosted-checkout-key-v1", c.provider, c.providerAccountId, a.customerAccountId, key.data]),
  });
}

const sessionSchema = z.object({
  requestId: paymentUuid, provider: providerName, providerAccountId: providerIdentifier, providerSessionId: providerIdentifier,
  // A real adapter must retrieve/bind this identifier from an authenticated provider response.
  providerPaymentId: providerIdentifier, amountCents: paymentAmount, currency: paymentCurrency,
  checkoutUrl: z.string().min(1).max(4096), expiresAt: isoInstant,
}).strict();
export type HostedSandboxSession = z.infer<typeof sessionSchema>;

const claimSchema = z.object({ requestId: paymentUuid, claimToken: providerIdentifier, reservedAt: isoInstant.optional() }).strict();
export type CheckoutClaim = z.infer<typeof claimSchema>;
export type CheckoutReservation = { kind: "CLAIMED"; claim: CheckoutClaim }
  | { kind: "REPLAY"; fingerprint: string; requestId: string; session: HostedSandboxSession }
  | { kind: "BUSY" | "CONFLICT" | "STALE" | "HELD" };

export interface HostedCheckoutStore {
  // Atomically recheck active account, actor grants, current ledger snapshot and reservation.
  // Scope client key by account; compare full fingerprint; reserve one in-flight invoice.
  // On uncertain provider outcome retain the claim; retry only by controlled lease recovery
  // with the original request and provider idempotency key. Never release on network error.
  reserve(plan: HostedCheckoutPlan, now: string): Promise<CheckoutReservation>;
  // Recheck the claim immediately before external I/O; never hold DB locks across the network.
  beforeCreate?(plan:HostedCheckoutPlan,claim:CheckoutClaim,now:string):Promise<boolean>;
  // Compare-and-set claim; recheck scope and ledger snapshot. Persist response and append evidence
  // in one transaction before returning SAVED. A stale response remains quarantined, never exposed.
  complete(plan: HostedCheckoutPlan, claim: CheckoutClaim, session: HostedSandboxSession, now: string): Promise<"SAVED" | "STALE" | "CONFLICT">;
}

export interface HostedSandboxCheckoutAdapter {
  // Test/sandbox only. A real adapter must guarantee provider-side idempotency for this key.
  // Send only provider-scoped identifiers and the server-derived payment details.
  createHostedCheckout(input: Readonly<{
    provider: string; providerAccountId: string; requestId: string;
    amountCents: number; currency: string; providerIdempotencyKey: string; reservedAt?: string;
  }>): Promise<unknown>;
}

export type HostedCheckoutResult = { kind: "READY"; requestId: string; checkoutUrl: string; expiresAt: string; replayed: boolean }
  | { kind: "DISABLED" | "INVALID_INPUT" | "NOT_PAYABLE" | "BUSY" | "CONFLICT" | "STALE" | "HELD" | "REVIEW_REQUIRED" };

export function validateHostedSandboxSession(connection: HostedSandboxConnection, plan: HostedCheckoutPlan, requestId: string, value: unknown, now: string): HostedSandboxSession | null {
  const session = sessionSchema.safeParse(value);
  if (!session.success || !isoInstant.safeParse(now).success) return null;
  const s = session.data;
  const remaining = Date.parse(s.expiresAt) - Date.parse(now);
  if (s.requestId !== requestId || s.provider !== plan.provider || s.providerAccountId !== plan.providerAccountId || s.amountCents !== plan.amountCents || s.currency !== plan.currency || remaining <= 0 || remaining > connection.maxSessionSeconds * 1000 || !checkoutAddressAllowed(connection, s.checkoutUrl,s.providerSessionId)) return null;
  if (connection.provider === "stripe" && (!stripeSandboxSessionId.safeParse(s.providerSessionId).success || s.providerPaymentId !== s.providerSessionId)) return null;
  return s;
}

// Intentionally NOT registered with Next.js or getPaymentProvider(). No live wiring exists.
// Only a trusted, authorized server caller (future sandbox composition) may supply scope/readInvoice.
export async function createHostedSandboxCheckout(input: unknown, scope: HostedCheckoutScope, configuration: unknown, dependencies: {
  readInvoice: (accountId: string, invoiceId: string) => Promise<unknown>;
  clock: () => Date;
  store: HostedCheckoutStore;
  adapter: HostedSandboxCheckoutAdapter;
}): Promise<HostedCheckoutResult> {
  const c = hostedSandboxConnection.safeParse(configuration);
  if (!c.success) return { kind: "DISABLED" };
  const command = paymentIntentInput.safeParse(input);
  const actor = scopeSchema.safeParse(scope);
  if (!command.success || !actor.success) return { kind: "INVALID_INPUT" };
  try {
    const invoiceId = command.data.invoiceId.toLowerCase();
    const invoice = invoiceSchema.safeParse(await dependencies.readInvoice(actor.data.customerAccountId, invoiceId));
    if (!invoice.success || invoice.data.id !== invoiceId) return { kind: "NOT_PAYABLE" };
    const plan = planHostedSandboxCheckout(c.data, actor.data, invoice.data, command.data.idempotencyKey);
    if (!plan) return { kind: "NOT_PAYABLE" };
    const now = dependencies.clock().toISOString();
    const reservation = await dependencies.store.reserve(plan, now);
    if (reservation.kind === "REPLAY") {
      if (reservation.fingerprint !== plan.fingerprint) return { kind: "CONFLICT" };
      const requestId = paymentUuid.safeParse(reservation.requestId);
      const session = requestId.success ? validateHostedSandboxSession(c.data, plan, requestId.data, reservation.session, dependencies.clock().toISOString()) : null;
      return session ? { kind: "READY", requestId: session.requestId, checkoutUrl: session.checkoutUrl, expiresAt: session.expiresAt, replayed: true } : { kind: "REVIEW_REQUIRED" };
    }
    if (reservation.kind !== "CLAIMED") return { kind: reservation.kind };
    const claim = claimSchema.safeParse(reservation.claim);
    if (!claim.success) return { kind: "REVIEW_REQUIRED" };
    if(dependencies.store.beforeCreate&&!await dependencies.store.beforeCreate(plan,claim.data,dependencies.clock().toISOString()))return {kind:"HELD"};
    const response = await dependencies.adapter.createHostedCheckout({ provider: plan.provider, providerAccountId: plan.providerAccountId,
      requestId: claim.data.requestId, amountCents: plan.amountCents, currency: plan.currency, providerIdempotencyKey: plan.providerIdempotencyKey,
      ...(claim.data.reservedAt && {reservedAt:claim.data.reservedAt}) });
    const completedAt = dependencies.clock().toISOString();
    const session = validateHostedSandboxSession(c.data, plan, claim.data.requestId, response, completedAt);
    if (!session) return { kind: "REVIEW_REQUIRED" };
    const saved = await dependencies.store.complete(plan, claim.data, session, completedAt);
    if (saved !== "SAVED") return { kind: saved };
    if (!validateHostedSandboxSession(c.data, plan, claim.data.requestId, session, dependencies.clock().toISOString())) return { kind: "REVIEW_REQUIRED" };
    // Do not expose internal provider payment identifiers or the claim token.
    return { kind: "READY", requestId: session.requestId, checkoutUrl: session.checkoutUrl, expiresAt: session.expiresAt, replayed: false };
  } catch {
    // Do not leak the provider response, credentials, or an uncertain payment result.
    return { kind: "REVIEW_REQUIRED" };
  }
}
