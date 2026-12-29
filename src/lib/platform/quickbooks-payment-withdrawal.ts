import { z } from "zod";
import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { SubscriptionConflictError, SubscriptionNotFoundError } from "./subscriptions";

export const paymentWithdrawalInput = z.object({
  action: z.literal("WITHDRAW"), connectionId: z.string().uuid(), approvalId: z.string().uuid(),
  reason: z.string().trim().min(1).max(1000), confirmed: z.literal(true),
}).strict();

export async function withdrawQuickBooksPaymentApproval(context: PlatformAuthorizationContext, input: unknown) {
  requirePlatformAuthorization(context, { permission: "platform.subscription.manage" });
  if (process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED !== "true") throw new SubscriptionConflictError("Sandbox administration disabled");
  const v = paymentWithdrawalInput.parse(input);
  return db.$transaction(async tx => {
    const [row] = await tx.$queryRaw<{ id: string; externalPaymentId: string; revision: number; withdrawn: boolean }[]>`
      SELECT p."id",p."externalPaymentId",p."revision",p."withdrawn" FROM "CommercialAccountingPaymentApproval" p
      JOIN "CommercialAccountingConnection" a ON a."id"=p."connectionId"
      WHERE p."id"=${v.approvalId}::uuid AND p."connectionId"=${v.connectionId}::uuid
      AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE' FOR UPDATE OF p
    `;
    if (!row) throw new SubscriptionNotFoundError();
    if (row.withdrawn) {
      const [prior] = await tx.$queryRaw<{ matches: boolean }[]>`
        SELECT ("actorIdentityId"=${context.platformIdentityId}::uuid AND "actorMembershipId"=${context.platformMembershipId}::uuid AND "reason"=${v.reason}) AS matches
        FROM "CommercialAccountingPaymentApprovalWithdrawal" WHERE "approvalId"=${row.id}::uuid
      `;
      if (prior?.matches) return { id: row.id, status: "WITHDRAWN" as const };
      throw new SubscriptionConflictError("Approval already withdrawn. Refresh history.");
    }
    const [evidence] = await tx.$queryRaw<{ exists: boolean }[]>`
      SELECT (EXISTS(SELECT 1 FROM "CommercialAccountingPaymentMap" WHERE "connectionId"=${v.connectionId}::uuid AND "externalPaymentId"=${row.externalPaymentId})
        OR EXISTS(SELECT 1 FROM "CommercialPayment" WHERE "reference"='QBO:'||${row.id}::text)) AS "exists"
    `;
    if (evidence.exists) throw new SubscriptionConflictError("Posted or uncertain payment evidence requires reconciliation; withdrawal is not a reversal.");
    await tx.$executeRaw`
      INSERT INTO "CommercialAccountingPaymentApprovalWithdrawal" ("approvalId","actorIdentityId","actorMembershipId","reason")
      VALUES (${row.id}::uuid,${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,${v.reason})
    `;
    await tx.$executeRaw`
      INSERT INTO "PlatformAuditEvent" ("id","actorIdentityId","actorMembershipId","action","entityType","entityId","reason","metadata")
      VALUES (gen_random_uuid(),${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,'accounting.payment.reconciliation.withdrawn',
        'CommercialAccountingPaymentApproval',${row.id}::uuid,${v.reason},${JSON.stringify({connectionId:v.connectionId,externalPaymentId:row.externalPaymentId,revision:row.revision,ledgerChanged:false})}::jsonb)
    `;
    return { id: row.id, status: "WITHDRAWN" as const };
  });
}
