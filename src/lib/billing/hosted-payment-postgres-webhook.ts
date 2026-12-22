import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { hostedSandboxConnection, isoInstant, paymentUuid, providerIdentifier, providerName } from "./hosted-payment-connection";
import { settlementEvent, type ExpectedSettlement, type SettlementEvent } from "./payment-reconciliation";
import { lockStripeFinancialMerchant } from "./stripe-sandbox-financial-lock";
import { decideVerifiedSettlement, type HostedSandboxWebhookStore, type SettlementIntakeDecision, type VerifiedSettlementObservation } from "./hosted-payment-webhook";

const sha = z.string().regex(/^[0-9a-f]{64}$/);
const observationSchema = z.object({ provider: providerName, providerAccountId: providerIdentifier, receivedAt: isoInstant, signedAt: isoInstant,
  rawBodySha256: sha, eventFingerprint: sha,
  event: settlementEvent.extend({ providerAccountId: providerIdentifier, providerPaymentId: providerIdentifier, providerEventId: providerIdentifier, requestId: paymentUuid }).strict(),
}).strict();

type Receipt = { id: bigint; rawBodySha256: string; eventFingerprint: string };
type Binding = ExpectedSettlement & { provider: string };

// Only verified normalized observations from the raw signature boundary may call this port.
// No provider credentials, endpoint, or ledger posting are registered here.
export function createPostgresHostedSandboxWebhookStore(client: PrismaClient, configuration: unknown): HostedSandboxWebhookStore {
  const policy = hostedSandboxConnection.parse(configuration);
  return {
    async recordVerified(value: VerifiedSettlementObservation): Promise<SettlementIntakeDecision> {
      const observation = observationSchema.parse(value);
      const e = observation.event;
      const fingerprint = createHash("sha256").update(JSON.stringify(["settlement-observation-v1", observation.provider, e.providerAccountId, e.providerPaymentId, e.providerEventId, e.requestId, e.amountCents, e.currency, e.status])).digest("hex");
      const age = Date.parse(observation.receivedAt) - Date.parse(observation.signedAt);
      if (observation.provider !== policy.provider || observation.providerAccountId !== policy.providerAccountId || e.providerAccountId !== policy.providerAccountId || fingerprint !== observation.eventFingerprint || age > policy.maxWebhookAgeSeconds * 1000 || age < -30000) throw new Error("Invalid verified sandbox evidence");
      return client.$transaction(async tx => {
        if(policy.provider==="stripe")await lockStripeFinancialMerchant(tx,policy.providerAccountId);
        // Record late evidence even after enrollment revocation, but never accept a
        // merchant that has no explicit historical sandbox enrollment.
        const merchant = await tx.$queryRaw<{ customerAccountId: string }[]>`SELECT "customerAccountId" FROM "HostedSandboxEnrollment" WHERE "provider"=${policy.provider} AND "providerAccountId"=${policy.providerAccountId} LIMIT 1`;
        if (!merchant.length) throw new Error("Sandbox merchant not enrolled");
        // Lock event identity first, then the request row. The latter is also used by
        // checkout finalization and serializes separate event IDs for one payment.
        const lockKey = JSON.stringify(["hosted-sandbox-event-v1", policy.provider, policy.providerAccountId, e.providerEventId]);
        await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey},0)) IS NULL AS "locked"`;
        await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "HostedSandboxCheckoutReservation" WHERE "id"=${e.requestId}::uuid AND "provider"=${policy.provider} AND "providerAccountId"=${policy.providerAccountId} FOR UPDATE
        `;
        const [existing] = await tx.$queryRaw<Receipt[]>`
          SELECT "id","rawBodySha256","eventFingerprint" FROM "HostedSandboxWebhookReceipt"
          WHERE "provider"=${policy.provider} AND "providerAccountId"=${policy.providerAccountId} AND "providerEventId"=${e.providerEventId}
        `;
        const cross=policy.provider==="stripe"?(await tx.$queryRaw<{exists:boolean}[]>`
          SELECT EXISTS(SELECT 1 FROM "StripeSandboxFinancialEventReceipt" WHERE "providerAccountId"=${policy.providerAccountId} AND "eventId"=${e.providerEventId}) AS "exists"
        `)[0].exists:false;
        if (existing) {
          const result = decideVerifiedSettlement(observation, { existing, expected: null, previousStatus: undefined });
          if (result === "EVENT_CONFLICT") {
            // Exact replays of a conflicting observation do not duplicate quarantine rows.
            await tx.$executeRaw`
              INSERT INTO "HostedSandboxWebhookConflict" ("receiptId","requestId","providerPaymentId","amountCents","currency","status","eventFingerprint","rawBodySha256","signedAt","receivedAt")
              VALUES (${existing.id},${e.requestId}::uuid,${e.providerPaymentId},${e.amountCents},${e.currency},${e.status},${observation.eventFingerprint},${observation.rawBodySha256},${new Date(observation.signedAt)},${new Date(observation.receivedAt)}) ON CONFLICT DO NOTHING
            `;
          }
          return cross?"EVENT_CONFLICT":result;
        }
        const [expected] = await tx.$queryRaw<Binding[]>`
          SELECT "requestId","provider","providerAccountId","providerPaymentId","amountCents","currency" FROM "HostedSandboxCheckoutSession"
          WHERE "requestId"=${e.requestId}::uuid AND "provider"=${policy.provider} AND "providerAccountId"=${policy.providerAccountId}
        `;
        const previous = expected ? await tx.$queryRaw<{ status: SettlementEvent["status"] }[]>`
          SELECT "status" FROM "HostedSandboxWebhookReceipt" WHERE "boundRequestId"=${expected.requestId}::uuid
          AND "decision" IN ('WAIT','MATCHED_FOR_REVIEW','REVIEW') ORDER BY "id" DESC LIMIT 1
        ` : [];
        const decision = cross?(expected?"BINDING_MISMATCH":"UNBOUND"):decideVerifiedSettlement(observation, { existing: null, expected: expected ?? null, previousStatus: previous[0]?.status });
        await tx.$executeRaw`
          INSERT INTO "HostedSandboxWebhookReceipt" ("provider","providerAccountId","providerEventId","requestId","boundRequestId","providerPaymentId","amountCents","currency","status","eventFingerprint","rawBodySha256","signedAt","receivedAt","decision")
          VALUES (${policy.provider},${policy.providerAccountId},${e.providerEventId},${e.requestId}::uuid,${expected?.requestId ?? null}::uuid,${e.providerPaymentId},${e.amountCents},${e.currency},${e.status},${observation.eventFingerprint},${observation.rawBodySha256},${new Date(observation.signedAt)},${new Date(observation.receivedAt)},${decision})
        `;
        return cross?"EVENT_CONFLICT":decision;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, maxWait: 5000, timeout: 15000 });
    },
  };
}
