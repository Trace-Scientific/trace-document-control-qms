import { z } from "zod";

const mandateEvent = z.object({
  customerAccountId: z.string().min(1).max(200),
  providerAccountId: z.string().min(1).max(200),
  providerMandateId: z.string().min(1).max(200),
  acceptanceVersion: z.number().int().positive(),
  status: z.enum(["ACTIVE", "REVOKED"]),
}).strict();

type MandateEvent = z.infer<typeof mandateEvent>;
type CurrentConsent = { action: "ACCEPTED" | "REVOKED"; version: number };

export function syntheticProviderAccount(customerAccountId: string) {
  return "synthetic:" + customerAccountId;
}

export function createAutopayMandateSandbox(currentConsent: (accountId: string) => CurrentConsent | undefined) {
  const byProviderMandate = new Map<string, MandateEvent>();
  const byAcceptance = new Map<string, MandateEvent>();

  function receiveMandate(input: unknown) {
    const parsed = mandateEvent.safeParse(input);
    if (!parsed.success) return { disposition: "MALFORMED_EVENT" } as const;
    const event = parsed.data;
    if (event.providerAccountId !== syntheticProviderAccount(event.customerAccountId)) {
      return { disposition: "ACCOUNT_MISMATCH" } as const;
    }

    const mandateKey = JSON.stringify([event.providerAccountId, event.providerMandateId]);
    const acceptanceKey = JSON.stringify([event.customerAccountId, event.acceptanceVersion]);
    const previous = byProviderMandate.get(mandateKey);
    if (previous && previous.acceptanceVersion !== event.acceptanceVersion) {
      return { disposition: "MANDATE_CONFLICT" } as const;
    }
    const bound = byAcceptance.get(acceptanceKey);
    if (bound && bound.providerMandateId !== event.providerMandateId) {
      return { disposition: "MANDATE_CONFLICT" } as const;
    }
    if (previous?.status === event.status) return { disposition: "UNCHANGED" } as const;
    if (previous?.status === "REVOKED") return { disposition: "MANDATE_REVOKED" } as const;

    // A revocation can arrive after customer revocation, or before its corresponding activation.
    if (event.status === "ACTIVE" || !previous) {
      const consent = currentConsent(event.customerAccountId);
      if (consent?.action !== "ACCEPTED" || consent.version !== event.acceptanceVersion) {
        return { disposition: "CONSENT_REQUIRED" } as const;
      }
    }

    byProviderMandate.set(mandateKey, event);
    byAcceptance.set(acceptanceKey, event);
    return { disposition: event.status } as const;
  }

  function readMandate(accountId: string) {
    const consent = currentConsent(accountId);
    if (consent?.action !== "ACCEPTED") return { status: "CONSENT_REQUIRED" } as const;
    const mandate = byAcceptance.get(JSON.stringify([accountId, consent.version]));
    return {
      status: mandate?.status ?? "AWAITING_MANDATE",
      acceptanceVersion: consent.version,
    } as const;
  }

  function activeMandate(accountId: string) {
    const consent = currentConsent(accountId);
    if (consent?.action !== "ACCEPTED") return undefined;
    const mandate = byAcceptance.get(JSON.stringify([accountId, consent.version]));
    return mandate?.status === "ACTIVE" ? { ...mandate } : undefined;
  }

  return { receiveMandate, readMandate, activeMandate };
}
