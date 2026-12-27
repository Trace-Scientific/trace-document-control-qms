import type {Prisma,PrismaClient} from "@prisma/client";
import {z} from "zod";
import {paymentUuid} from "./hosted-payment-connection";
import type {HostedCheckoutScope} from "./hosted-payment-checkout";
import {hostedSandboxDigest,hostedSandboxTransactionOptions,lockHostedSandboxInvoiceSnapshot,lockHostedSandboxScope,type HostedSandboxReservationRow} from "./hosted-payment-postgres-checkout";
import {recoveryEvidenceFields,recoveryTarget} from "./hosted-payment-recovery";
import {lockFinancialActor} from "./stripe-sandbox-acceptance-postgres";
import {lockStripeFinancialMerchant} from "./stripe-sandbox-financial-lock";
import {stripeFinancialWebhookPolicy} from "./stripe-sandbox-financial-webhook";

type Tx=Prisma.TransactionClient;
type Reservation=HostedSandboxReservationRow&{organizationId:string;caseId:string|null;invoiceNumber:string};
type Lookup={id:string;status:string|null;terminalUnpaid:boolean|null;providerPaymentId:string|null;evidenceSha256:string|null;createdAt:Date;observedAt:Date|null;now:Date};
type Disposition={id:string;lookupId:string;reviewerUserId:string;revisionSha256:string;createdAt:Date;decision:"RELEASE_READINESS_ONLY"};
const grant="billing.sandbox.recovery.disposition";
const view=(row:Disposition)=>({id:row.id,lookupId:row.lookupId,reviewerUserId:row.reviewerUserId,decision:row.decision,createdAt:row.createdAt.toISOString()});

/** No provider client or reservation deletion. Exact read-only evidence can record
 * independent readiness but never authorizes a second checkout. */
export function createPostgresStripeRecoveryDispositionStore(client:PrismaClient,configuration:unknown,authorizedScope:HostedCheckoutScope){
  const parsedPolicy=stripeFinancialWebhookPolicy(configuration);
  if(!parsedPolicy)throw new Error("Invalid sandbox policy");
  const policy=parsedPolicy;
  const scope={customerAccountId:paymentUuid.parse(authorizedScope.customerAccountId),userId:paymentUuid.parse(authorizedScope.userId)};
  const transaction=<T>(fn:(tx:Tx)=>Promise<T>)=>client.$transaction(fn,hostedSandboxTransactionOptions);
  async function load(tx:Tx,requestId:string){
    await lockStripeFinancialMerchant(tx,policy.providerAccountId);
    const org=await lockHostedSandboxScope(tx,policy,scope);
    if(!org||!await lockFinancialActor(tx,org,scope.userId))return null;
    const [r]=await tx.$queryRaw<Reservation[]>`
      SELECT r.*,c."id" AS "caseId",i."invoiceNumber"::text AS "invoiceNumber" FROM "HostedSandboxCheckoutReservation" r
      JOIN "CommercialInvoice" i ON i."id"=r."invoiceId" AND i."customerAccountId"=r."customerAccountId"
      LEFT JOIN "HostedSandboxRecoveryCase" c ON c."requestId"=r."id"
      WHERE r."id"=${requestId}::uuid AND r."customerAccountId"=${scope.customerAccountId}::uuid AND r."organizationId"=${org}::uuid
      AND r."provider"='stripe' AND r."providerAccountId"=${policy.providerAccountId} FOR UPDATE OF r
    `;
    return r??null;
  }
  async function context(tx:Tx,r:Reservation){
    const [prior]=await tx.$queryRaw<Disposition[]>`SELECT * FROM "StripeSandboxRecoveryDisposition" WHERE "requestId"=${r.id}::uuid ORDER BY "ordinal" DESC LIMIT 1`;
    const base={requestId:r.id,invoiceNumber:r.invoiceNumber,currency:r.currency,amountCents:r.amountCents,reservationRetained:true as const,prior:prior?view(prior):null};
    const [lookup]=r.caseId?await tx.$queryRaw<Lookup[]>`
      SELECT l."id",l."createdAt",o."createdAt" AS "observedAt",o."status",o."terminalUnpaid",o."providerPaymentId",o."evidenceSha256",clock_timestamp() AS "now"
      FROM "HostedSandboxRecoveryLookup" l LEFT JOIN "HostedSandboxRecoveryObservation" o ON o."lookupId"=l."id"
      WHERE l."caseId"=${r.caseId}::uuid ORDER BY l."ordinal" DESC LIMIT 1
    `:[];
    const status=lookup?.status??null;
    const held=(reason:string)=>({...base,kind:"HELD" as const,reason,status});
    if(!lookup||!r.caseId)return held("LOOKUP_REQUIRED");
    if(!lookup.observedAt||!lookup.terminalUnpaid||lookup.status!=="EXPIRED"||!lookup.providerPaymentId||!lookup.evidenceSha256)return held("TERMINAL_UNPAID_PROOF_REQUIRED");
    const [conflict]=await tx.$queryRaw<{held:boolean}[]>`SELECT stripe_sandbox_recovery_conflict(${r.id}::uuid,${r.caseId}::uuid,${r.providerAccountId},${lookup.providerPaymentId}) AS "held"`;
    if(conflict.held)return held("CONTRADICTORY_EVIDENCE");
    if(hostedSandboxDigest(recoveryEvidenceFields(recoveryTarget(r,r.id),{status:"EXPIRED",providerPaymentId:lookup.providerPaymentId,terminalUnpaid:true}))!==lookup.evidenceSha256)return held("EVIDENCE_INTEGRITY");
    const invoice=await lockHostedSandboxInvoiceSnapshot(tx,scope.customerAccountId,r.invoiceId);
    if(!invoice||invoice.revision!==r.revision||invoice.remainingCents!==String(r.amountCents)||invoice.currency!==r.currency)return held("INVOICE_CHANGED");
    const revision=hostedSandboxDigest(JSON.stringify(["stripe-sandbox-recovery-disposition-v1",r.id,r.caseId,lookup.id,lookup.evidenceSha256,r.revision]));
    if(prior?.lookupId===lookup.id&&prior.revisionSha256===revision)return {...base,kind:"RECORDED" as const,status,revision,lookupId:lookup.id,canRecord:false};
    const age=lookup.now.getTime()-lookup.createdAt.getTime();
    if(age<0||age>120000||lookup.observedAt<lookup.createdAt||lookup.observedAt>lookup.now)return held("STALE_LOOKUP");
    return {...base,kind:"READY" as const,status,revision,lookupId:lookup.id,evidenceSha256:lookup.evidenceSha256,canRecord:r.userId!==scope.userId&&await lockFinancialActor(tx,r.organizationId,scope.userId,grant)};
  }
  return {
    async preview(requestValue:string){
      const request=paymentUuid.safeParse(requestValue);if(!request.success)return null;
      return transaction(async tx=>{const r=await load(tx,request.data);return r?context(tx,r):null;});
    },
    async record(requestValue:string,lookupValue:string,revisionValue:string){
      const request=paymentUuid.safeParse(requestValue),lookup=paymentUuid.safeParse(lookupValue),revision=z.string().regex(/^[a-f0-9]{64}$/).safeParse(revisionValue);
      if(!request.success||!lookup.success||!revision.success)return {kind:"INVALID"} as const;
      return transaction(async tx=>{
        const r=await load(tx,request.data);
        if(!r||r.userId===scope.userId||!r.caseId||!await lockFinancialActor(tx,r.organizationId,scope.userId,grant))return {kind:"DENIED"} as const;
        const [prior]=await tx.$queryRaw<Disposition[]>`SELECT * FROM "StripeSandboxRecoveryDisposition" WHERE "requestId"=${r.id}::uuid AND "lookupId"=${lookup.data}::uuid`;
        if(prior)return {kind:prior.reviewerUserId===scope.userId&&prior.revisionSha256===revision.data?"RECORDED":"CONFLICT"} as const;
        const c=await context(tx,r);
        if(c.kind==="HELD")return {kind:"HELD"} as const;
        if(c.revision!==revision.data||c.lookupId!==lookup.data)return {kind:"STALE"} as const;
        if(c.kind!=="READY"||!c.canRecord)return {kind:"DENIED"} as const;
        await tx.$executeRaw`INSERT INTO "StripeSandboxRecoveryDisposition" ("requestId","caseId","lookupId","customerAccountId","organizationId","ownerUserId","reviewerUserId","evidenceSha256","revisionSha256")
          VALUES (${r.id}::uuid,${r.caseId}::uuid,${lookup.data}::uuid,${scope.customerAccountId}::uuid,${r.organizationId}::uuid,${r.userId}::uuid,${scope.userId}::uuid,${c.evidenceSha256},${c.revision})`;
        return {kind:"RECORDED"} as const;
      });
    },
    async history(requestValue:string,offset=0){
      const request=paymentUuid.safeParse(requestValue);if(!request.success||!Number.isInteger(offset)||offset<0||offset>10000)return null;
      return transaction(async tx=>{
        if(!await load(tx,request.data))return null;
        const rows=await tx.$queryRaw<Disposition[]>`SELECT * FROM "StripeSandboxRecoveryDisposition" WHERE "requestId"=${request.data}::uuid ORDER BY "ordinal" DESC LIMIT 11 OFFSET ${offset}`;
        return {rows:rows.slice(0,10).map(view),offset,hasMore:rows.length>10};
      });
    }
  };
}
