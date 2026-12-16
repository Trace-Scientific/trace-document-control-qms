import { z } from "zod";
import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { recoveryEligibilityInput } from "./quickbooks-invoice-recovery-eligibility";
import { SubscriptionConflictError } from "./subscriptions";

export const adoptionWithdrawalInput = recoveryEligibilityInput.extend({
  authorizationId: z.string().uuid(),
  confirmed: z.literal(true),
  reason: z.string().trim().min(1).max(1000),
});

export async function withdrawInvoiceAdoptionIntent(
  context: PlatformAuthorizationContext,
  input: z.infer<typeof adoptionWithdrawalInput>,
) {
  requirePlatformAuthorization(context, { permission: "platform.subscription.manage" });
  if (process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED !== "true") throw new Error("Sandbox authorization unavailable");
  const { connectionId, jobId, reviewId, authorizationId, reason } = adoptionWithdrawalInput.parse(input);

  return db.$transaction(async tx => {
    const [scope] = await tx.$queryRaw<{ id: string }[]>`
      SELECT a."id"
      FROM "CommercialAccountingInvoiceAdoptionAuthorization" a
      JOIN "CommercialAccountingInvoiceRecoveryReview" r ON r."id"=a."reviewId"
      JOIN "CommercialAccountingSyncJob" j ON j."id"=r."jobId" AND j."connectionId"=r."connectionId"
      JOIN "CommercialAccountingConnection" c ON c."id"=j."connectionId"
      WHERE a."id"=${authorizationId}::uuid AND r."id"=${reviewId}::uuid
        AND j."id"=${jobId}::uuid AND c."id"=${connectionId}::uuid AND j."operation"='INVOICE_EXPORT'
        AND a."decision"='ADOPTION_INTENT_EXECUTION_DISABLED'
        AND c."provider"='QUICKBOOKS_ONLINE' AND c."environment"='SANDBOX'
      FOR UPDATE OF j
    `;
    if (!scope) throw new SubscriptionConflictError("Adoption intent is unavailable for this review");

    const [withdrawal] = await tx.$queryRaw<{ withdrawnAt: Date }[]>`
      INSERT INTO "CommercialAccountingInvoiceAdoptionWithdrawal" ("authorizationId","actorIdentityId","actorMembershipId","reason")
      VALUES (${authorizationId}::uuid,${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,${reason})
      ON CONFLICT ("authorizationId") DO NOTHING
      RETURNING "withdrawnAt"
    `;
    if (!withdrawal) throw new SubscriptionConflictError("Adoption intent was already withdrawn");

    await tx.$executeRaw`
      INSERT INTO "PlatformAuditEvent" ("id","actorIdentityId","actorMembershipId","action","entityType","entityId","reason","metadata")
      VALUES (gen_random_uuid(),${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,
        'accounting.invoice.adoption.intent.withdrawn','CommercialAccountingSyncJob',${jobId}::uuid,${reason},
        ${JSON.stringify({ connectionId, reviewId, authorizationId, withdrawnAt: withdrawal.withdrawnAt })}::jsonb)
    `;
    return { id: authorizationId, withdrawnAt: withdrawal.withdrawnAt, adoptionEnabled: false, retryEnabled: false };
  });
}
