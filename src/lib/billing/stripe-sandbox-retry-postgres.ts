import {randomUUID} from "node:crypto";
import type {Prisma,PrismaClient} from "@prisma/client";
import {z} from "zod";
import {paymentUuid} from "./hosted-payment-connection";
import type {HostedCheckoutScope} from "./hosted-payment-checkout";
import {heldBySandboxRetry,hostedSandboxDigest,hostedSandboxTransactionOptions,lockHostedSandboxInvoiceSnapshot,lockHostedSandboxScope,type HostedSandboxReservationRow} from "./hosted-payment-postgres-checkout";
import {recoveryEvidenceFields,recoveryTarget} from "./hosted-payment-recovery";
import {lockFinancialActor} from "./stripe-sandbox-acceptance-postgres";
import {lockStripeFinancialMerchant} from "./stripe-sandbox-financial-lock";
import {stripeFinancialWebhookPolicy} from "./stripe-sandbox-financial-webhook";

type Tx=Prisma.TransactionClient;
type Reservation=HostedSandboxReservationRow&{organizationId:string};
type Evidence={id:string;caseId:string;lookupId:string;reviewerUserId:string;evidenceSha256:string;revisionSha256:string;providerPaymentId:string;valid:boolean};
type Authorization={id:string;dispositionId:string;actorUserId:string;retryIdempotencyKey:string;revisionSha256:string;createdAt:Date;valid:boolean};
const grant="billing.sandbox.recovery.retry",readinessGrant="billing.sandbox.recovery.disposition";
const sha=z.string().regex(/^[0-9a-f]{64}$/);
const publicAuthorization=(a:Authorization)=>({id:a.id,dispositionId:a.dispositionId,actorUserId:a.actorUserId,createdAt:a.createdAt.toISOString()});

/** Authorize at most one replacement of the root reservation. Neither this store
 * nor an authorization can initiate a provider call or return a checkout URL.
 * The original owner may resolve the server-generated key through the detached
 * application; the reservation trigger consumes it exactly once. */
export function createPostgresStripeSandboxRetryStore(client:PrismaClient,configuration:unknown,authorizedScope:HostedCheckoutScope){
  const parsed=stripeFinancialWebhookPolicy(configuration);if(!parsed)throw new Error("Explicit Stripe sandbox configuration required");
  const policy=parsed,scope=Object.freeze({customerAccountId:paymentUuid.parse(authorizedScope.customerAccountId),userId:paymentUuid.parse(authorizedScope.userId)});
  const transaction=<T>(fn:(tx:Tx)=>Promise<T>)=>client.$transaction(async tx=>{await lockStripeFinancialMerchant(tx,policy.providerAccountId);return fn(tx);},hostedSandboxTransactionOptions);
  async function load(tx:Tx,request:string,ownerOnly=false){
    const org=await lockHostedSandboxScope(tx,policy,scope);
    if(!org||(!ownerOnly&&!await lockFinancialActor(tx,org,scope.userId)))return null;
    const [r]=await tx.$queryRaw<Reservation[]>`
      SELECT * FROM "HostedSandboxCheckoutReservation" WHERE "id"=${request}::uuid AND "customerAccountId"=${scope.customerAccountId}::uuid
      AND "organizationId"=${org}::uuid AND "provider"='stripe' AND "providerAccountId"=${policy.providerAccountId} FOR UPDATE
    `;
    if(!r||(ownerOnly&&r.userId!==scope.userId))return null;
    return r;
  }
  async function currentAuthorization(tx:Tx,request:string,consumedId?:string){
    const [a]=await tx.$queryRaw<Authorization[]>`
      SELECT "id","dispositionId","actorUserId","retryIdempotencyKey","revisionSha256","createdAt",stripe_sandbox_retry_authorization_current("id",${!consumedId}) AS "valid"
      FROM "StripeSandboxRetryAuthorization" WHERE "requestId"=${request}::uuid AND (${consumedId??null}::uuid IS NULL OR "id"=${consumedId??null}::uuid)
      ORDER BY "ordinal" DESC LIMIT 1
    `;
    return a??null;
  }
  async function child(tx:Tx,request:string){
    const [r]=await tx.$queryRaw<{id:string;retryAuthorizationId:string}[]>`SELECT "id","retryAuthorizationId" FROM "HostedSandboxCheckoutReservation" WHERE "retryOfRequestId"=${request}::uuid FOR UPDATE`;
    return r??null;
  }
  async function currentEvidence(tx:Tx,r:Reservation){
    const [d]=await tx.$queryRaw<Evidence[]>`
      SELECT d."id",d."caseId",d."lookupId",d."reviewerUserId",d."evidenceSha256",d."revisionSha256",o."providerPaymentId",
        stripe_sandbox_retry_evidence_current(d."requestId",d."id",true) AS "valid"
      FROM "StripeSandboxRecoveryDisposition" d JOIN "HostedSandboxRecoveryObservation" o ON o."lookupId"=d."lookupId"
      WHERE d."requestId"=${r.id}::uuid ORDER BY d."ordinal" DESC LIMIT 1
    `;
    if(!d?.valid||!d.providerPaymentId)return null;
    if(hostedSandboxDigest(recoveryEvidenceFields(recoveryTarget(r,r.id),{status:"EXPIRED",providerPaymentId:d.providerPaymentId,terminalUnpaid:true}))!==d.evidenceSha256)return null;
    if(hostedSandboxDigest(JSON.stringify(["stripe-sandbox-recovery-disposition-v1",r.id,d.caseId,d.lookupId,d.evidenceSha256,r.revision]))!==d.revisionSha256)return null;
    return d;
  }
  async function unchangedInvoice(tx:Tx,r:Reservation){
    const invoice=await lockHostedSandboxInvoiceSnapshot(tx,scope.customerAccountId,r.invoiceId);
    return !!invoice&&invoice.revision===r.revision&&invoice.remainingCents===String(r.amountCents)&&invoice.currency===r.currency;
  }
  async function context(tx:Tx,r:Reservation){
    const base={requestId:r.id,originalRetained:true as const};
    if(r.retryOfRequestId)return {...base,kind:"HELD" as const,reason:"RETRY_LIMIT_REACHED",authorization:null};
    const replacement=await child(tx,r.id);
    const authorization=await currentAuthorization(tx,r.id,replacement?.retryAuthorizationId);
    const visible=authorization?publicAuthorization(authorization):null;
    const held=(reason:string)=>({...base,kind:"HELD" as const,reason,authorization:visible});
    if(replacement){
      return await heldBySandboxRetry(tx,replacement.id)?held("RETRY_CONTRADICTORY_EVIDENCE"):
        {...base,kind:"CONSUMED" as const,replacementRequestId:replacement.id,authorization:visible};
    }
    const d=await currentEvidence(tx,r);
    if(!d)return held("CURRENT_TERMINAL_READINESS_REQUIRED");
    if(!await unchangedInvoice(tx,r))return held("INVOICE_CHANGED");
    if(authorization?.valid&&authorization.dispositionId===d.id)return {...base,kind:"AUTHORIZED" as const,authorization:visible};
    if(authorization?.dispositionId===d.id)return held("NEW_INDEPENDENT_READINESS_REQUIRED");
    const revision=hostedSandboxDigest(JSON.stringify(["stripe-sandbox-retry-v1",r.id,d.id,d.revisionSha256,r.revision,authorization?.id??null]));
    const canAuthorize=scope.userId!==r.userId&&scope.userId!==d.reviewerUserId&&await lockFinancialActor(tx,r.organizationId,scope.userId,grant)
      &&await lockFinancialActor(tx,r.organizationId,d.reviewerUserId,readinessGrant);
    return {...base,kind:"READY" as const,revision,dispositionId:d.id,authorization:visible,canAuthorize};
  }
  return {
    async preview(value:string){
      const request=paymentUuid.safeParse(value);if(!request.success)return null;
      return transaction(async tx=>{const r=await load(tx,request.data);return r?context(tx,r):null;});
    },
    async authorize(requestValue:string,dispositionValue:string,revisionValue:string){
      const request=paymentUuid.safeParse(requestValue),disposition=paymentUuid.safeParse(dispositionValue),rev=sha.safeParse(revisionValue);
      if(!request.success||!disposition.success||!rev.success)return {kind:"INVALID"} as const;
      return transaction(async tx=>{
        const r=await load(tx,request.data);
        if(!r||r.userId===scope.userId||!await lockFinancialActor(tx,r.organizationId,scope.userId,grant))return {kind:"DENIED"} as const;
        const [existing]=await tx.$queryRaw<{actorUserId:string;revisionSha256:string}[]>`SELECT "actorUserId","revisionSha256" FROM "StripeSandboxRetryAuthorization" WHERE "requestId"=${r.id}::uuid AND "dispositionId"=${disposition.data}::uuid`;
        if(existing)return {kind:existing.actorUserId===scope.userId&&existing.revisionSha256===rev.data?"AUTHORIZED":"CONFLICT"} as const;
        const c=await context(tx,r);
        if(c.kind!=="READY")return {kind:"HELD"} as const;
        if(c.revision!==rev.data||c.dispositionId!==disposition.data)return {kind:"STALE"} as const;
        if(!c.canAuthorize)return {kind:"DENIED"} as const;
        await tx.$executeRaw`
          INSERT INTO "StripeSandboxRetryAuthorization" ("requestId","dispositionId","customerAccountId","organizationId","ownerUserId","actorUserId","retryIdempotencyKey","revisionSha256")
          VALUES (${r.id}::uuid,${disposition.data}::uuid,${scope.customerAccountId}::uuid,${r.organizationId}::uuid,${r.userId}::uuid,${scope.userId}::uuid,${randomUUID()}::uuid,${rev.data})
        `;
        return {kind:"AUTHORIZED"} as const;
      });
    },
    async history(value:string,offset=0){
      const request=paymentUuid.safeParse(value);if(!request.success||!Number.isInteger(offset)||offset<0||offset>10000)return null;
      return transaction(async tx=>{
        if(!await load(tx,request.data))return null;
        const rows=await tx.$queryRaw<(Authorization&{replacementRequestId:string|null})[]>`
          SELECT a."id",a."dispositionId",a."actorUserId",a."createdAt",r."id" AS "replacementRequestId"
          FROM "StripeSandboxRetryAuthorization" a LEFT JOIN "HostedSandboxCheckoutReservation" r ON r."retryAuthorizationId"=a."id"
          WHERE a."requestId"=${request.data}::uuid ORDER BY a."ordinal" DESC LIMIT 11 OFFSET ${offset}
        `;
        return {rows:rows.slice(0,10).map(a=>({...publicAuthorization(a),replacementRequestId:a.replacementRequestId})),offset,hasMore:rows.length>10};
      });
    },
    // Only for the detached owner-side application, not exposed to workbench HTTP.
    async ownerRetryCommand(value:string){
      const request=paymentUuid.safeParse(value);if(!request.success)return null;
      return transaction(async tx=>{
        const r=await load(tx,request.data,true);
        if(!r||r.retryOfRequestId||!await unchangedInvoice(tx,r))return null;
        const replacement=await child(tx,r.id),a=await currentAuthorization(tx,r.id,replacement?.retryAuthorizationId);
        if(!a?.valid||replacement&&await heldBySandboxRetry(tx,replacement.id))return null;
        // The checkout transaction performs the final exact proof and scope check.
        return {invoiceId:r.invoiceId,idempotencyKey:a.retryIdempotencyKey};
      });
    },
  };
}
