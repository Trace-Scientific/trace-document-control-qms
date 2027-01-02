import type { Prisma } from "@prisma/client";

// Lock order: Stripe merchant, then account/reservation/event. This serializes
// observation commits, signed receipt intake, and current-revision review across
// all enrolled tenants sharing a test merchant. No external I/O under this lock.
export async function lockStripeFinancialMerchant(tx:Prisma.TransactionClient,accountId:string){
  const key=JSON.stringify(["stripe-sandbox-financial-merchant-v1",accountId]);
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0)) IS NULL AS "locked"`;
}
