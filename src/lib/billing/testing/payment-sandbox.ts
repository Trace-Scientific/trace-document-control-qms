import { randomUUID } from "node:crypto";
import { z } from "zod";
import { autopayConsentInput, paymentIntentInput } from "../payment-intent-input";
import type { HostedPaymentInput, HostedPaymentSession } from "../payment-provider";
import { assessSettlement, type ExpectedSettlement } from "../payment-reconciliation";

const idempotencyKey = z.string().uuid();
const acceptConsent = autopayConsentInput.extend({ accepted: z.literal(true), idempotencyKey });
const revokeConsent = z.object({ expectedVersion: z.number().int().nonnegative(), idempotencyKey }).strict();
const checkoutOutcome = z.object({ sessionId: z.string().uuid(), status: z.enum(["PENDING", "SETTLED", "FAILED"]) }).strict();

type FixtureInvoice = {
  id: string;
  customerAccountId: string;
  status: "DRAFT" | "ISSUED" | "VOIDED";
  remainingCents: number;
  currency: string;
};
type FixtureActor = { id: string; customerAccountId: string; canManagePayments: boolean; canReadBilling: boolean };
type Checkout = {
  actorId: string;
  request: HostedPaymentInput;
  session: HostedPaymentSession;
  expected: ExpectedSettlement;
};
type ConsentEvidence = {
  actorId: string;
  customerAccountId: string;
  action: "ACCEPTED" | "REVOKED";
  consentVersion: string;
  version: number;
  idempotencyKey: string;
  recordedAt: string;
};

export class SandboxPaymentError extends Error {}

// A test-only rehearsal with process-local fixtures and a deterministic session lifetime.
// The synthetic checkout URL is evidence of the handoff contract. Outcomes are injected by the test runner.
export function createPaymentSandbox(fixtures: {
  actors: readonly FixtureActor[];
  invoices: readonly FixtureInvoice[];
  consentVersion: string;
  now: () => Date;
}) {
  const actors = new Map(fixtures.actors.map(actor => [actor.id, { ...actor }]));
  const invoices = new Map(fixtures.invoices.map(invoice => [invoice.id, { ...invoice }]));
  const byRequest = new Map<string, Checkout>();
  const bySession = new Map<string, Checkout>();
  const outcomes = new Map<string, z.infer<typeof checkoutOutcome>["status"]>();
  const evidence = new Map<string, ConsentEvidence[]>();

  function forActor(actorId: string) {
    const candidate = actors.get(actorId);
    if (!candidate?.canManagePayments) throw new SandboxPaymentError("Payment management required.");
    const actor = candidate;
    const keyFor = (key: string) => actor.customerAccountId + ":" + key;
    const events = () => evidence.get(actor.customerAccountId) ?? [];

    function openCheckout(input: unknown) {
      if (!actor.canReadBilling) throw new SandboxPaymentError("Billing read required.");
      const command = paymentIntentInput.parse(input);
      const invoiceId = command.invoiceId.toLowerCase();
      const requestId = command.idempotencyKey.toLowerCase();
      const key = keyFor(requestId);
      const prior = byRequest.get(key);
      if (prior) {
        if (prior.actorId !== actor.id || prior.request.invoiceId !== invoiceId) {
          throw new SandboxPaymentError("Checkout key already used for a different request.");
        }
        return { ...prior.session, replayed: true };
      }

      const invoice = invoices.get(invoiceId);
      if (!invoice || invoice.customerAccountId !== actor.customerAccountId || invoice.status !== "ISSUED") {
        throw new SandboxPaymentError("Invoice unavailable.");
      }
      if (!Number.isSafeInteger(invoice.remainingCents) || invoice.remainingCents <= 0 ||
          invoice.remainingCents > 2147483647 || !/^[A-Z]{3}$/.test(invoice.currency)) {
        throw new SandboxPaymentError("No supported invoice balance to collect.");
      }

      const request = {
        invoiceId, idempotencyKey: requestId, customerAccountId: actor.customerAccountId,
        amountCents: invoice.remainingCents, currency: invoice.currency,
      };
      const providerSessionId = randomUUID();
      const session = {
        providerSessionId, checkoutUrl: `https://checkout.trace-qms.invalid/${providerSessionId}`,
        expiresAt: new Date(fixtures.now().getTime() + 30 * 60 * 1000).toISOString(),
      };
      const checkout = {
        actorId: actor.id, request, session,
        expected: {
          providerAccountId: "synthetic:" + actor.customerAccountId, providerPaymentId: providerSessionId,
          requestId, amountCents: request.amountCents, currency: request.currency,
        },
      };
      byRequest.set(key, checkout);
      bySession.set(providerSessionId, checkout);
      return { ...session, replayed: false };
    }

    function simulateCheckoutOutcome(input: unknown) {
      if (!actor.canReadBilling) throw new SandboxPaymentError("Billing read required.");
      const outcome = checkoutOutcome.parse(input);
      const sessionId = outcome.sessionId.toLowerCase();
      const { status } = outcome;
      const checkout = bySession.get(sessionId);
      if (!checkout || checkout.actorId !== actor.id) throw new SandboxPaymentError("Checkout session unavailable.");
      const previous = outcomes.get(sessionId);
      if (previous && previous !== "PENDING" && previous !== status) {
        throw new SandboxPaymentError("Checkout already has a terminal outcome.");
      }
      if (!previous && fixtures.now().getTime() >= Date.parse(checkout.session.expiresAt)) {
        throw new SandboxPaymentError("Checkout session expired.");
      }

      const review = assessSettlement(checkout.expected, {
        ...checkout.expected, providerEventId: sessionId + ":" + status, status,
      });
      outcomes.set(sessionId, status);
      return {
        status, review, replayed: previous === status,
        amountCents: checkout.request.amountCents, currency: checkout.request.currency,
      };
    }

    function recordConsent(input: unknown, action: ConsentEvidence["action"]) {
      const acceptance = action === "ACCEPTED" ? acceptConsent.parse(input) : null;
      const command = acceptance ?? revokeConsent.parse(input);
      const history = events();
      const current = history.at(-1);
      const consentVersion = acceptance?.consentVersion ?? current?.consentVersion;
      const requestId = command.idempotencyKey.toLowerCase();
      const prior = history.find(record => record.idempotencyKey === requestId);
      if (prior) {
        if (prior.actorId !== actor.id || prior.action !== action || prior.version !== command.expectedVersion + 1 ||
            (action === "ACCEPTED" && prior.consentVersion !== consentVersion)) {
          throw new SandboxPaymentError("Consent key already used for a different request.");
        }
        return { ...prior, replayed: true };
      }
      if ((current?.version ?? 0) !== command.expectedVersion) throw new SandboxPaymentError("Consent version changed.");
      if (action === "ACCEPTED" && consentVersion !== fixtures.consentVersion) {
        throw new SandboxPaymentError("Review the current consent terms.");
      }
      if (action === "ACCEPTED" && current?.action === "ACCEPTED" && current.consentVersion === consentVersion) {
        throw new SandboxPaymentError("Consent already recorded.");
      }
      if (action === "REVOKED" && current?.action !== "ACCEPTED") throw new SandboxPaymentError("No active consent to revoke.");
      if (!consentVersion) throw new SandboxPaymentError("Consent terms required.");

      const recorded: ConsentEvidence = {
        actorId: actor.id, customerAccountId: actor.customerAccountId, action, consentVersion,
        version: command.expectedVersion + 1, idempotencyKey: requestId, recordedAt: fixtures.now().toISOString(),
      };
      evidence.set(actor.customerAccountId, [...history, recorded]);
      return { ...recorded, replayed: false };
    }

    return {
      openCheckout, simulateCheckoutOutcome,
      acceptAutopayConsent: (input: unknown) => recordConsent(input, "ACCEPTED"),
      revokeAutopayConsent: (input: unknown) => recordConsent(input, "REVOKED"),
      readConsent: () => ({
        autopayEnabled: false as const,
        version: events().at(-1)?.version ?? 0,
        history: events().map(record => ({ ...record })),
      }),
    };
  }

  return { forActor };
}
