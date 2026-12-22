import type { PrismaClient } from "@prisma/client";
import { hostedSandboxTransactionOptions } from "./hosted-payment-postgres-checkout";
import { lockStripeFinancialMerchant } from "./stripe-sandbox-financial-lock";
import { financialEventFingerprint, stripeFinancialWebhookPolicy, verifiedStripeFinancialEvent, type StripeFinancialWebhookStore } from "./stripe-sandbox-financial-webhook";

/** Merchant-scoped immutable receipt store. Unbound events may arrive before a
 * financial scan. Never assign a tenant or learn a charge/PI binding from them. */
export function createPostgresStripeFinancialWebhookStore(client:PrismaClient,configuration:unknown):StripeFinancialWebhookStore{
  const policy=stripeFinancialWebhookPolicy(configuration);
  if(!policy)throw new Error("Explicit Stripe sandbox configuration required");
  return {async recordVerified(input){
    const v=verifiedStripeFinancialEvent.parse(input),e=v.event,age=Date.parse(v.receivedAt)-Date.parse(v.signedAt);
    if(v.providerAccountId!==policy.providerAccountId||financialEventFingerprint(v.providerAccountId,e)!==v.eventFingerprint
      ||age>policy.maxWebhookAgeSeconds*1000||age< -30000||e.eventCreated*1000>Date.parse(v.signedAt)+30000)throw new Error("Invalid authenticated Stripe financial evidence");
    return client.$transaction(async tx=>{
      await lockStripeFinancialMerchant(tx,policy.providerAccountId);
      const merchant=await tx.$queryRaw<{customerAccountId:string}[]>`SELECT "customerAccountId" FROM "HostedSandboxEnrollment" WHERE "provider"='stripe' AND "providerAccountId"=${policy.providerAccountId} LIMIT 1`;
      if(!merchant.length)throw new Error("Stripe sandbox merchant not enrolled");
      const [prior]=await tx.$queryRaw<{eventFingerprint:string;rawBodySha256:string}[]>`
        SELECT "eventFingerprint","rawBodySha256" FROM "StripeSandboxFinancialEventReceipt" WHERE "providerAccountId"=${policy.providerAccountId} AND "eventId"=${e.eventId} AND NOT "isConflict"
      `;
      const [cross]=await tx.$queryRaw<{exists:boolean}[]>`
        SELECT EXISTS(SELECT 1 FROM "HostedSandboxWebhookReceipt" WHERE "provider"='stripe' AND "providerAccountId"=${policy.providerAccountId} AND "providerEventId"=${e.eventId}) AS "exists"
      `;
      const same=prior?.eventFingerprint===v.eventFingerprint&&prior.rawBodySha256===v.rawBodySha256;
      if(same)return cross.exists?"EVENT_CONFLICT":"DUPLICATE";
      await tx.$executeRaw`
        INSERT INTO "StripeSandboxFinancialEventReceipt" ("providerAccountId","eventId","kind","eventType","objectId","chargeId","paymentIntentId","amountCents","currency","status","objectCreated","eventCreated","eventFingerprint","rawBodySha256","signedAt","receivedAt","isConflict")
        VALUES (${policy.providerAccountId},${e.eventId},${e.kind},${e.eventType},${e.objectId},${e.chargeId},${e.paymentIntentId},${e.amountCents},${e.currency},${e.status},${e.objectCreated},${e.eventCreated},${v.eventFingerprint},${v.rawBodySha256},${new Date(v.signedAt)},${new Date(v.receivedAt)},${!!prior})
        ON CONFLICT ("providerAccountId","eventId","eventFingerprint","rawBodySha256") DO NOTHING
      `;
      return prior||cross.exists?"EVENT_CONFLICT":"RECORDED_FOR_REVIEW";
    },hostedSandboxTransactionOptions);
  }};
}
