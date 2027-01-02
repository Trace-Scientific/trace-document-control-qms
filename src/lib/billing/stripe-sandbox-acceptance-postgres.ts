import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { isoInstant, paymentUuid } from "./hosted-payment-connection";
import type { HostedCheckoutScope } from "./hosted-payment-checkout";
import { hostedSandboxTransactionOptions, lockHostedSandboxScope } from "./hosted-payment-postgres-checkout";
import { stripeFinancialWebhookPolicy } from "./stripe-sandbox-financial-webhook";
import { lockStripeFinancialMerchant } from "./stripe-sandbox-financial-lock";

type Tx=Prisma.TransactionClient;
const authorizeGrant="billing.sandbox.financial.authorize";
const revocationReason=z.enum(["OPERATOR_WITHDRAWN","SCOPE_CHANGED","SYNTHETIC_DATA_UNCONFIRMED","FURTHER_REVIEW_REQUIRED"]);
export const stripeSandboxFinancialAuthorization=z.object({
  mode:z.literal("SANDBOX"),purpose:z.literal("READ_ONLY_FINANCIAL_ACCEPTANCE"),approvalId:paymentUuid,
  providerAccountId:z.string().regex(/^acct_[A-Za-z0-9]{1,100}$/),requestId:paymentUuid,customerAccountId:paymentUuid,actorUserId:paymentUuid,
  issuedAt:isoInstant,expiresAt:isoInstant,
}).strict();
export type StripeSandboxAuthorization=z.infer<typeof stripeSandboxFinancialAuthorization>;

export async function lockFinancialActor(tx:Tx,org:string,actor:string,extra?:string){
  const users=await tx.$queryRaw<{id:string}[]>`SELECT "id" FROM "User" WHERE "organizationId"=${org}::uuid AND "id"=${actor}::uuid AND "status"='ACTIVE' FOR SHARE`;
  if(!users.length)return false;
  const rows=await tx.$queryRaw<{key:string}[]>`
    SELECT p."key" FROM "UserRole" ur JOIN "RolePermission" rp ON rp."roleId"=ur."roleId" JOIN "Permission" p ON p."id"=rp."permissionId"
    WHERE ur."organizationId"=${org}::uuid AND ur."userId"=${actor}::uuid AND ur."scopeType"='ORGANIZATION' AND ur."scopeId" IS NULL
      AND p."key" IN ('billing.read','billing.payment.manage','billing.sandbox.financial.review',${extra??""}) FOR SHARE OF ur,rp,p
  `;
  const keys=new Set(rows.map(r=>r.key));
  return ["billing.read","billing.payment.manage","billing.sandbox.financial.review",...(extra?[extra]:[])].every(k=>keys.has(k));
}

export async function lockDurableFinancialAuthorization(tx:Tx,a:StripeSandboxAuthorization,org:string,owner:string){
  const [record]=await tx.$queryRaw<{issuerUserId:string}[]>`
    SELECT a."issuerUserId" FROM "StripeSandboxAcceptanceAuthorization" a
    JOIN "HostedSandboxCheckoutReservation" r ON r."id"=a."requestId"
    WHERE a."id"=${a.approvalId}::uuid AND a."requestId"=${a.requestId}::uuid AND a."customerAccountId"=${a.customerAccountId}::uuid
      AND a."organizationId"=${org}::uuid AND a."ownerUserId"=${owner}::uuid AND a."collectorUserId"=${a.actorUserId}::uuid
      AND r."providerAccountId"=${a.providerAccountId} AND r."provider"='stripe'
      AND a."issuedAt"=${new Date(a.issuedAt)} AND a."expiresAt"=${new Date(a.expiresAt)}
      AND a."issuedAt"<=clock_timestamp() AND a."expiresAt">clock_timestamp()
      AND NOT EXISTS(SELECT 1 FROM "StripeSandboxAcceptanceRevocation" v WHERE v."authorizationId"=a."id")
    FOR UPDATE OF a
  `;
  return !!record&&await lockFinancialActor(tx,org,record.issuerUserId,authorizeGrant);
}

/** Trusted server-side operator only; no public endpoint, no provider traffic.
 * Issuance attests that synthetic-data/test-account review was performed by an
 * independent operator, not that the software has verified the external account. */
export function createPostgresStripeSandboxAcceptanceStore(client:PrismaClient,configuration:unknown,authorizedScope:HostedCheckoutScope){
  const policy=stripeFinancialWebhookPolicy(configuration);
  if(!policy)throw new Error("Explicit Stripe sandbox configuration required");
  const scope=Object.freeze({customerAccountId:paymentUuid.parse(authorizedScope.customerAccountId),userId:paymentUuid.parse(authorizedScope.userId)});
  const transaction=<T>(fn:(tx:Tx)=>Promise<T>)=>client.$transaction(async tx=>{await lockStripeFinancialMerchant(tx,policy.providerAccountId);return fn(tx);},hostedSandboxTransactionOptions);
  async function load(tx:Tx,requestId:string){
    const org=await lockHostedSandboxScope(tx,policy!,scope);
    if(!org||!await lockFinancialActor(tx,org,scope.userId,authorizeGrant))return null;
    const [r]=await tx.$queryRaw<{owner:string}[]>`
      SELECT r."userId" AS "owner" FROM "HostedSandboxCheckoutReservation" r JOIN "HostedSandboxCheckoutSession" s ON s."requestId"=r."id"
      WHERE r."id"=${requestId}::uuid AND r."customerAccountId"=${scope.customerAccountId}::uuid AND r."organizationId"=${org}::uuid
      AND r."provider"='stripe' AND r."providerAccountId"=${policy!.providerAccountId} AND r."currency"='USD' AND r."amountCents"<=${policy!.maxAmountCents}
      AND s."providerSessionId" ~ '^cs_test_[A-Za-z0-9]{1,180}$' AND s."providerPaymentId"=s."providerSessionId" FOR UPDATE OF r
    `;
    return r?{org,owner:r.owner}:null;
  }
  return {
    async issue(requestIdValue:string,collectorValue:string,attestation:unknown,minutes=5,issuanceIdValue:string=randomUUID()){
      const request=paymentUuid.safeParse(requestIdValue),collector=paymentUuid.safeParse(collectorValue),issuanceId=paymentUuid.safeParse(issuanceIdValue);
      if(!request.success||!collector.success||!issuanceId.success||attestation!=="SYNTHETIC_READ_ONLY_ACCEPTANCE"||!Number.isInteger(minutes)||minutes<3||minutes>15)return {kind:"INVALID"} as const;
      return transaction(async tx=>{
        const found=await load(tx,request.data);
        if(!found||found.owner===scope.userId||collector.data===scope.userId||!await lockFinancialActor(tx,found.org,collector.data))return {kind:"DENIED"} as const;
        const [clock]=await tx.$queryRaw<{now:Date}[]>`SELECT date_trunc('milliseconds',clock_timestamp()) AS "now"`;
        const expires=new Date(clock.now.getTime()+minutes*60000);
        const [row]=await tx.$queryRaw<{id:string}[]>`
          INSERT INTO "StripeSandboxAcceptanceAuthorization" ("id","requestId","customerAccountId","organizationId","ownerUserId","collectorUserId","issuerUserId","purpose","issuedAt","expiresAt")
          VALUES (${issuanceId.data}::uuid,${request.data}::uuid,${scope.customerAccountId}::uuid,${found.org}::uuid,${found.owner}::uuid,${collector.data}::uuid,${scope.userId}::uuid,'SYNTHETIC_READ_ONLY_ACCEPTANCE',${clock.now},${expires})
          ON CONFLICT ("id") DO NOTHING RETURNING "id"
        `;
        if(!row){
          // A lost response can be confirmed without creating or extending an
          // authorization; a reused ID with different scope/inputs is a conflict.
          const [prior]=await tx.$queryRaw<{issuedAt:Date;expiresAt:Date}[]>`
            SELECT "issuedAt","expiresAt" FROM "StripeSandboxAcceptanceAuthorization"
            WHERE "id"=${issuanceId.data}::uuid AND "requestId"=${request.data}::uuid
              AND "customerAccountId"=${scope.customerAccountId}::uuid AND "organizationId"=${found.org}::uuid
              AND "collectorUserId"=${collector.data}::uuid AND "issuerUserId"=${scope.userId}::uuid
              AND "expiresAt"-"issuedAt"=make_interval(mins=>${minutes}::int)
          `;
          if(!prior)return {kind:"CONFLICT"} as const;
          return {kind:"ALREADY_ISSUED",authorization:{mode:"SANDBOX",purpose:"READ_ONLY_FINANCIAL_ACCEPTANCE",approvalId:issuanceId.data,
            providerAccountId:policy.providerAccountId,requestId:request.data,customerAccountId:scope.customerAccountId,actorUserId:collector.data,
            issuedAt:prior.issuedAt.toISOString(),expiresAt:prior.expiresAt.toISOString()} satisfies StripeSandboxAuthorization} as const;
        }
        const authorization:StripeSandboxAuthorization={mode:"SANDBOX",purpose:"READ_ONLY_FINANCIAL_ACCEPTANCE",approvalId:row.id,
          providerAccountId:policy.providerAccountId,requestId:request.data,customerAccountId:scope.customerAccountId,actorUserId:collector.data,
          issuedAt:clock.now.toISOString(),expiresAt:expires.toISOString()};
        return {kind:"ISSUED",authorization} as const;
      });
    },
    async revoke(requestIdValue:string,approvalValue:string,reasonValue:unknown){
      const request=paymentUuid.safeParse(requestIdValue),approval=paymentUuid.safeParse(approvalValue),reason=revocationReason.safeParse(reasonValue);
      if(!request.success||!approval.success||!reason.success)return "INVALID" as const;
      return transaction(async tx=>{
        const found=await load(tx,request.data);
        if(!found||found.owner===scope.userId)return "DENIED" as const;
        const [a]=await tx.$queryRaw<{collectorUserId:string}[]>`
          SELECT "collectorUserId" FROM "StripeSandboxAcceptanceAuthorization" WHERE "id"=${approval.data}::uuid AND "requestId"=${request.data}::uuid
          AND "customerAccountId"=${scope.customerAccountId}::uuid AND "organizationId"=${found.org}::uuid FOR UPDATE
        `;
        if(!a||a.collectorUserId===scope.userId)return "DENIED" as const;
        const count=await tx.$executeRaw`INSERT INTO "StripeSandboxAcceptanceRevocation" ("authorizationId","actorUserId","reason")
          VALUES (${approval.data}::uuid,${scope.userId}::uuid,${reason.data}) ON CONFLICT ("authorizationId") DO NOTHING`;
        return count?"REVOKED" as const:"ALREADY_REVOKED" as const;
      });
    },
    async history(requestIdValue:string,limit=25,offset=0){
      const request=paymentUuid.safeParse(requestIdValue);
      if(!request.success||!Number.isInteger(limit)||limit<1||limit>50||!Number.isInteger(offset)||offset<0||offset>10000)return null;
      return transaction(async tx=>{
        if(!await load(tx,request.data))return null;
        const rows=await tx.$queryRaw<{id:string;collectorUserId:string;issuerUserId:string;issuedAt:Date;expiresAt:Date;used:boolean;revoked:boolean;expired:boolean}[]>`
          SELECT a."id",a."collectorUserId",a."issuerUserId",a."issuedAt",a."expiresAt",
          EXISTS(SELECT 1 FROM "StripeSandboxFinancialAttempt" f WHERE f."approvalId"=a."id") AS "used",
          EXISTS(SELECT 1 FROM "StripeSandboxAcceptanceRevocation" v WHERE v."authorizationId"=a."id") AS "revoked",
          a."expiresAt"<=clock_timestamp() AS "expired"
          FROM "StripeSandboxAcceptanceAuthorization" a WHERE a."requestId"=${request.data}::uuid
          ORDER BY a."issuedAt" DESC,a."id" DESC LIMIT ${limit} OFFSET ${offset}
        `;
        return rows.map(r=>({...r,issuedAt:r.issuedAt.toISOString(),expiresAt:r.expiresAt.toISOString()}));
      });
    },
  };
}
