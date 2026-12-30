import type {Prisma,PrismaClient} from "@prisma/client";
import {z} from "zod";
import {paymentUuid} from "./hosted-payment-connection";
import type {HostedCheckoutScope} from "./hosted-payment-checkout";
import {hostedSandboxDigest,hostedSandboxTransactionOptions,lockHostedSandboxScope,lockHostedSandboxInvoiceSnapshot} from "./hosted-payment-postgres-checkout";
import {lockFinancialActor} from "./stripe-sandbox-acceptance-postgres";
import {lockStripeFinancialMerchant} from "./stripe-sandbox-financial-lock";
import {classifySandboxAutopayNotice,sandboxNoticeKind,sandboxNoticeText,type SandboxNoticeKind} from "./stripe-sandbox-autopay-notice";
import {autopayFailureHistoryCursor,autopayQueueFilter,type AutopayQueueFilter} from "./stripe-sandbox-autopay-input";
import {formatSandboxAutopayQueue} from "./sandbox-queue-export";
import {stripeFinancialWebhookPolicy} from "./stripe-sandbox-financial-webhook";

type Tx=Prisma.TransactionClient;
type Consent={id:string;previousId:string|null;actorUserId:string;action:"ACCEPTED"|"REVOKED";createdAt:Date;mandateActorId:string|null;mandateAt:Date|null};
type Schedule={id:string;consentId:string;actorUserId:string;invoiceId:string;invoiceRevision:string;amountCents:number;currency:string;dueAt:Date;createdAt:Date;outcome:Outcome|null;outcomeActorId:string|null;outcomeAt:Date|null};
type Notice={kind:SandboxNoticeKind;actorUserId:string;revisionSha256:string;createdAt:Date};
type FailureFollowup={actorUserId:string;invoiceState:"UNCHANGED_BALANCE"|"INVOICE_CHANGED_OR_HELD";revisionSha256:string;createdAt:Date};
type FailureHistoryRow=FailureFollowup&{version:"v1"|"v2"};
export type SandboxAutopayFailureHistory={history:(Omit<FailureHistoryRow,"createdAt">&{createdAt:string})[];nextBefore:string|null};
type Invoice={id:string;number:string;dueAt:Date|null};
const outcomeSchema=z.enum(["SIMULATED_SUCCESS","FAILED_MANUAL_FALLBACK","CANCELLED"]);
type Outcome=z.infer<typeof outcomeSchema>;
const sha=z.string().regex(/^[0-9a-f]{64}$/);
const grants={consent:"billing.sandbox.autopay.consent",mandate:"billing.sandbox.autopay.mandate",schedule:"billing.sandbox.autopay.schedule",rehearse:"billing.sandbox.autopay.rehearse",notice:"billing.sandbox.autopay.notice",followup:"billing.sandbox.autopay.followup"} as const;
const showConsent=(c:Consent)=>({...c,createdAt:c.createdAt.toISOString(),mandateAt:c.mandateAt?.toISOString()??null});
const showSchedule=(s:Schedule)=>({...s,dueAt:s.dueAt.toISOString(),createdAt:s.createdAt.toISOString(),outcomeAt:s.outcomeAt?.toISOString()??null});

/** Detached rehearsal administration only. No transport, credentials, payment
 * method, charge execution, scheduler registration or commercial ledger writer. */
export function createPostgresStripeSandboxAutopayStore(client:PrismaClient,configuration:unknown,authorizedScope:HostedCheckoutScope){
  const parsed=stripeFinancialWebhookPolicy(configuration);if(!parsed)throw new Error("Explicit Stripe sandbox configuration required");
  const policy=parsed,scope=Object.freeze({customerAccountId:paymentUuid.parse(authorizedScope.customerAccountId),userId:paymentUuid.parse(authorizedScope.userId)});
  const transaction=<T>(fn:(tx:Tx)=>Promise<T>)=>client.$transaction(async tx=>{await lockStripeFinancialMerchant(tx,policy.providerAccountId);return fn(tx);},hostedSandboxTransactionOptions);
  async function access(tx:Tx,extra?:string){
    const org=await lockHostedSandboxScope(tx,policy,scope);
    return org&&await lockFinancialActor(tx,org,scope.userId,extra)?org:null;
  }
  async function consent(tx:Tx,org:string,offset=0,limit=1){
    return tx.$queryRaw<Consent[]>`
      SELECT c."id",c."previousId",c."actorUserId",c."action",c."createdAt",m."actorUserId" AS "mandateActorId",m."createdAt" AS "mandateAt"
      FROM "StripeSandboxAutopayConsent" c LEFT JOIN "StripeSandboxAutopayMandate" m ON m."consentId"=c."id"
      WHERE c."providerAccountId"=${policy.providerAccountId} AND c."customerAccountId"=${scope.customerAccountId}::uuid AND c."organizationId"=${org}::uuid
      ORDER BY c."ordinal" DESC LIMIT ${limit} OFFSET ${offset}
    `;
  }
  async function currentMandate(tx:Tx,org:string,c:Consent|undefined){
    return !!c&&c.action==="ACCEPTED"&&!!c.mandateActorId
      &&await lockFinancialActor(tx,org,c.actorUserId,grants.consent)&&await lockFinancialActor(tx,org,c.mandateActorId,grants.mandate);
  }
  async function schedule(tx:Tx,org:string,id:string,byInvoice=false){
    const [row]=await tx.$queryRaw<Schedule[]>`
      SELECT s."id",s."consentId",s."actorUserId",s."invoiceId",s."invoiceRevision",s."amountCents",s."currency",s."dueAt",s."createdAt",
        o."outcome",o."actorUserId" AS "outcomeActorId",o."createdAt" AS "outcomeAt"
      FROM "StripeSandboxAutopaySchedule" s LEFT JOIN "StripeSandboxAutopayOutcome" o ON o."scheduleId"=s."id"
      WHERE s."providerAccountId"=${policy.providerAccountId} AND s."customerAccountId"=${scope.customerAccountId}::uuid AND s."organizationId"=${org}::uuid
      AND ((${byInvoice} AND s."invoiceId"=${id}::uuid) OR (NOT ${byInvoice} AND s."id"=${id}::uuid))
    `;
    return row??null;
  }
  async function invoiceSnapshot(tx:Tx,id:string){
    const snapshot=await lockHostedSandboxInvoiceSnapshot(tx,scope.customerAccountId,id);
    if(!snapshot||snapshot.currency!=="USD"||BigInt(snapshot.remainingCents)>BigInt(policy.maxAmountCents))return null;
    const [r]=await tx.$queryRaw<{dueAt:Date;reserved:boolean}[]>`SELECT i."dueAt",(EXISTS(SELECT 1 FROM "HostedSandboxCheckoutReservation" x WHERE x."invoiceId"=i."id") OR EXISTS(SELECT 1 FROM "StripeSandboxAutopaySchedule" x WHERE x."invoiceId"=i."id" AND x."providerAccountId"<>${policy.providerAccountId})) AS "reserved" FROM "CommercialInvoice" i WHERE i."id"=${id}::uuid AND i."customerAccountId"=${scope.customerAccountId}::uuid`;
    if(!r?.dueAt||r.reserved)return null;
    return {revision:snapshot.revision,amountCents:Number(snapshot.remainingCents),currency:snapshot.currency,dueAt:r.dueAt};
  }
  function matches(s:Schedule,invoice:NonNullable<Awaited<ReturnType<typeof invoiceSnapshot>>>|null){
    return !!invoice&&s.invoiceRevision===invoice.revision&&s.amountCents===invoice.amountCents&&s.currency===invoice.currency&&s.dueAt.getTime()===invoice.dueAt.getTime();
  }
  function independent(s:Schedule,c:Consent|undefined){return !!c&&![s.actorUserId,c.actorUserId,c.mandateActorId].includes(scope.userId);}
  async function now(tx:Tx){const [r]=await tx.$queryRaw<{now:Date}[]>`SELECT clock_timestamp() AS "now"`;return r.now;}
  async function noticeContext(tx:Tx,s:Schedule,c:Consent|undefined,snapshot:Awaited<ReturnType<typeof invoiceSnapshot>>,mandateActive:boolean,at:Date){
    const kind=classifySandboxAutopayNotice({dueAt:s.dueAt,now:at,invoiceCurrent:matches(s,snapshot),mandateCurrent:mandateActive&&c?.id===s.consentId,outcome:s.outcome});
    const revision=kind?hostedSandboxDigest(JSON.stringify(["SANDBOX_NOTICE_V1",s.id,kind,s.invoiceRevision,s.outcome,s.outcomeAt?.toISOString()??null,s.consentId])):null;
    const history=await tx.$queryRaw<Notice[]>`SELECT "kind","actorUserId","revisionSha256","createdAt" FROM "StripeSandboxAutopayNotice" WHERE "scheduleId"=${s.id}::uuid ORDER BY "createdAt" DESC,"kind"`;
    return {kind,revision,history:history.map(r=>({...r,createdAt:r.createdAt.toISOString()})),recorded:!!kind&&history.some(r=>r.kind===kind)};
  }
  async function failureContext(tx:Tx,s:Schedule,snapshot:Awaited<ReturnType<typeof invoiceSnapshot>>){
    if(s.outcome!=="FAILED_MANUAL_FALLBACK")return null;
    const invoiceState=matches(s,snapshot)?"UNCHANGED_BALANCE" as const:"INVOICE_CHANGED_OR_HELD" as const;
    const [current]=await tx.$queryRaw<{revision:string|null}[]>`SELECT stripe_sandbox_autopay_failure_revision(${s.id}::uuid,${invoiceState}) AS "revision"`;
    if(!current?.revision)return null;
    const revision=current.revision;
    const [prior]=await tx.$queryRaw<FailureFollowup[]>`SELECT "actorUserId","invoiceState","revisionSha256","createdAt" FROM "StripeSandboxAutopayFailureFollowupRevision" WHERE "scheduleId"=${s.id}::uuid AND "revisionSha256"=${revision}`;
    return {invoiceState,revision,prior:prior?{...prior,createdAt:prior.createdAt.toISOString()}:null,
      independent:scope.userId!==s.actorUserId&&scope.userId!==s.outcomeActorId};
  }
  // Cursor identity stays schedule/tenant-bound and compares the stored
  // precise timestamp in SQL. Legacy and revision receipts can share a hash;
  // the version discriminator makes the ordering and cursor unambiguous.
  async function failureHistoryPage(tx:Tx,org:string,scheduleId:string,before:string|null):Promise<SandboxAutopayFailureHistory|null>{
    if(before){
      const [cursor]=await tx.$queryRaw<{present:boolean}[]>`
        SELECT EXISTS(SELECT 1 FROM "StripeSandboxAutopayFailureFollowup" WHERE "scheduleId"=${scheduleId}::uuid
          AND "organizationId"=${org}::uuid AND 'v1:'||"revisionSha256"=${before})
          OR EXISTS(SELECT 1 FROM "StripeSandboxAutopayFailureFollowupRevision" WHERE "scheduleId"=${scheduleId}::uuid
          AND "organizationId"=${org}::uuid AND 'v2:'||"revisionSha256"=${before}) AS present`;
      if(!cursor?.present)return null;
    }
    const rows=await tx.$queryRaw<FailureHistoryRow[]>`
      WITH history AS (
        SELECT "actorUserId","invoiceState","revisionSha256","createdAt",'v1'::text AS version FROM "StripeSandboxAutopayFailureFollowup"
          WHERE "scheduleId"=${scheduleId}::uuid AND "organizationId"=${org}::uuid
        UNION ALL
        SELECT "actorUserId","invoiceState","revisionSha256","createdAt",'v2'::text AS version FROM "StripeSandboxAutopayFailureFollowupRevision"
          WHERE "scheduleId"=${scheduleId}::uuid AND "organizationId"=${org}::uuid
      ), boundary AS (SELECT "createdAt","revisionSha256",version FROM history WHERE version||':'||"revisionSha256"=${before}::text)
      SELECT * FROM history h WHERE ${before}::text IS NULL OR
        (h."createdAt",h."revisionSha256",h.version)<(SELECT "createdAt","revisionSha256",version FROM boundary)
      ORDER BY "createdAt" DESC,"revisionSha256" DESC,version DESC LIMIT 11
    `;
    const history=rows.slice(0,10).map(row=>({...row,createdAt:row.createdAt.toISOString()}));
    const last=history.at(-1);
    return {history,nextBefore:rows.length>10&&last?last.version+":"+last.revisionSha256:null};
  }
  return {
    async failureHistory(scheduleValue:string,beforeValue?:string){
      const id=paymentUuid.safeParse(scheduleValue),before=autopayFailureHistoryCursor.optional().safeParse(beforeValue);
      if(!id.success||!before.success)return null;
      return transaction(async tx=>{
        const org=await access(tx);if(!org)return null;
        const s=await schedule(tx,org,id.data);
        if(s?.outcome!=="FAILED_MANUAL_FALLBACK")return null;
        return failureHistoryPage(tx,org,s.id,before.data??null);
      });
    },
    async page(offset=0,historyOffset=0,options:{invoiceId?:string;filter?:AutopayQueueFilter;exportRequested?:boolean}={}){
      const filter=options.filter??"all",invoiceId=options.invoiceId??null;
      if(![offset,historyOffset].every(n=>Number.isInteger(n)&&n>=0&&n<=10000)||!autopayQueueFilter.safeParse(filter).success||invoiceId!==null&&!paymentUuid.safeParse(invoiceId).success)return null;
      return transaction(async tx=>{
        const org=await access(tx);if(!org)return null;
        const [c]=await consent(tx,org),history=await consent(tx,org,historyOffset,11);
        const mandateActive=await currentMandate(tx,org,c);
        const permissions={consent:await lockFinancialActor(tx,org,scope.userId,grants.consent),mandate:await lockFinancialActor(tx,org,scope.userId,grants.mandate),schedule:await lockFinancialActor(tx,org,scope.userId,grants.schedule),rehearse:await lockFinancialActor(tx,org,scope.userId,grants.rehearse),notice:await lockFinancialActor(tx,org,scope.userId,grants.notice),followup:await lockFinancialActor(tx,org,scope.userId,grants.followup)};
        const invoices=await tx.$queryRaw<Invoice[]>`
          SELECT i."id",i."invoiceNumber"::text AS "number",i."dueAt"
          FROM "CommercialInvoice" i WHERE i."customerAccountId"=${scope.customerAccountId}::uuid AND
          ((i."status"='ISSUED' AND i."currency"='USD' AND commercial_invoice_remaining(i."id")>0)
           OR EXISTS(SELECT 1 FROM "StripeSandboxAutopaySchedule" s WHERE s."invoiceId"=i."id" AND s."providerAccountId"=${policy.providerAccountId} AND s."customerAccountId"=${scope.customerAccountId}::uuid AND s."organizationId"=${org}::uuid))
          AND (${invoiceId}::uuid IS NULL OR i."id"=${invoiceId}::uuid)
          AND (${filter}='all' OR EXISTS(SELECT 1 FROM "StripeSandboxAutopaySchedule" s LEFT JOIN "StripeSandboxAutopayOutcome" o ON o."scheduleId"=s."id"
            WHERE s."invoiceId"=i."id" AND s."customerAccountId"=${scope.customerAccountId}::uuid AND s."organizationId"=${org}::uuid AND s."providerAccountId"=${policy.providerAccountId}
            AND ((${filter}='scheduled' AND o."scheduleId" IS NULL) OR (${filter}='failed' AND o."outcome"='FAILED_MANUAL_FALLBACK'))))
          ORDER BY i."dueAt" ASC NULLS LAST,i."id" LIMIT 11 OFFSET ${offset}
        `;
        const at=await now(tx);
        const rows=[];
        for(const i of invoices.slice(0,10)){
          const s=await schedule(tx,org,i.id,true),snapshot=await invoiceSnapshot(tx,i.id);
          const status=s?.outcome??(s?(!mandateActive||c?.id!==s.consentId?"CONSENT_OR_MANDATE_HELD":!matches(s,snapshot)?"INVOICE_OR_CHECKOUT_HELD":s.dueAt>at?"SCHEDULED":"DUE"):
            !snapshot?"INVOICE_OR_CHECKOUT_HELD":!mandateActive?"CONSENT_OR_MANDATE_HELD":"AVAILABLE");
          const notice=s?await noticeContext(tx,s,c,snapshot,mandateActive,at):null;
          const failure=s?await failureContext(tx,s,snapshot):null;
          const followupHistory=failure&&s?await failureHistoryPage(tx,org,s.id,null):null;
          rows.push({notice:notice&&s?{...notice,text:notice.kind?sandboxNoticeText(notice.kind,i.number,s.amountCents,s.dueAt):null,canRecord:!!notice.kind&&!notice.recorded&&permissions.notice}:null,
            failure:failure&&followupHistory?{...failure,...followupHistory,historyTruncated:followupHistory.nextBefore!==null,canReview:!failure.prior&&permissions.followup&&failure.independent}:null,invoiceId:i.id,invoiceNumber:i.number,dueAt:s?.dueAt.toISOString()??i.dueAt?.toISOString()??null,amountCents:s?.amountCents??snapshot?.amountCents??null,
            revision:snapshot?.revision??null,schedule:s?showSchedule(s):null,status,canSchedule:status==="AVAILABLE"&&permissions.schedule,
            canCancel:!!s&&!s.outcome&&permissions.schedule,canRehearse:status==="DUE"&&!!s&&permissions.rehearse&&independent(s,c)});
        }
        const page={mode:"SANDBOX" as const,consent:c?showConsent(c):null,mandateActive,permissions,canApproveMandate:!!c&&c.action==="ACCEPTED"&&!c.mandateActorId&&c.actorUserId!==scope.userId&&permissions.mandate&&await lockFinancialActor(tx,org,c.actorUserId,grants.consent),
          rows,offset,hasMore:invoices.length>10,consentHistory:history.slice(0,10).map(showConsent),historyOffset,historyHasMore:history.length>10};
        let exportCsv:string|undefined;
        if(options.exportRequested){
          const observedAt=at.toISOString();
          exportCsv=formatSandboxAutopayQueue(page,observedAt,filter,options.invoiceId);
          await tx.auditEvent.create({data:{organizationId:org,actorUserId:scope.userId,action:"BILLING_SANDBOX_QUEUE_EXPORTED_CSV",entityType:"CustomerAccount",entityId:scope.customerAccountId,
            metadata:{mode:"SANDBOX",queue:"autopay",filter,offset,invoiceId,rowCount:page.rows.length,hasMore:page.hasMore,observedAt,sha256:hostedSandboxDigest(exportCsv)}}});
        }
        return {...page,...(exportCsv===undefined?{}:{exportCsv})};
      });
    },
    async recordConsent(idValue:string,previousValue:string|null,action:"ACCEPTED"|"REVOKED"){
      const id=paymentUuid.safeParse(idValue),previous=paymentUuid.nullable().safeParse(previousValue);
      if(!id.success||!previous.success||!["ACCEPTED","REVOKED"].includes(action))return "INVALID" as const;
      return transaction(async tx=>{
        const org=await access(tx,grants.consent);if(!org)return "DENIED" as const;
        const [existing]=await tx.$queryRaw<Consent[]>`SELECT "id","previousId","actorUserId","action" FROM "StripeSandboxAutopayConsent" WHERE "id"=${id.data}::uuid AND "providerAccountId"=${policy.providerAccountId} AND "customerAccountId"=${scope.customerAccountId}::uuid AND "organizationId"=${org}::uuid`;
        if(existing)return existing.actorUserId===scope.userId&&existing.action===action&&existing.previousId===previous.data?"RECORDED" as const:"CONFLICT" as const;
        const [c]=await consent(tx,org);
        if((c?.id??null)!==previous.data)return "STALE" as const;
        if(c?.action===action||!c&&action==="REVOKED")return "NOT_REQUIRED" as const;
        const inserted=await tx.$executeRaw`INSERT INTO "StripeSandboxAutopayConsent" ("id","providerAccountId","customerAccountId","organizationId","actorUserId","previousId","action","termsVersion")
          VALUES (${id.data}::uuid,${policy.providerAccountId},${scope.customerAccountId}::uuid,${org}::uuid,${scope.userId}::uuid,${previous.data}::uuid,${action},'SYNTHETIC_AUTOPAY_V1') ON CONFLICT ("id") DO NOTHING`;
        return inserted===1?"RECORDED" as const:"CONFLICT" as const;
      });
    },
    async approveMandate(value:string){
      const id=paymentUuid.safeParse(value);if(!id.success)return "INVALID" as const;
      return transaction(async tx=>{
        const org=await access(tx,grants.mandate);if(!org)return "DENIED" as const;
        const [c]=await consent(tx,org);
        if(!c||c.id!==id.data||c.action!=="ACCEPTED")return "STALE" as const;
        if(c.actorUserId===scope.userId||!await lockFinancialActor(tx,org,c.actorUserId,grants.consent))return "DENIED" as const;
        if(c.mandateActorId)return c.mandateActorId===scope.userId?"RECORDED" as const:"CONFLICT" as const;
        await tx.$executeRaw`INSERT INTO "StripeSandboxAutopayMandate" ("consentId","providerAccountId","customerAccountId","organizationId","actorUserId") VALUES (${c.id}::uuid,${policy.providerAccountId},${scope.customerAccountId}::uuid,${org}::uuid,${scope.userId}::uuid)`;
        return "RECORDED" as const;
      });
    },
    async scheduleInvoice(invoiceValue:string,consentValue:string,revisionValue:string){
      const id=paymentUuid.safeParse(invoiceValue),consentId=paymentUuid.safeParse(consentValue),rev=sha.safeParse(revisionValue);if(!id.success||!consentId.success||!rev.success)return "INVALID" as const;
      return transaction(async tx=>{
        const org=await access(tx,grants.schedule);if(!org)return "DENIED" as const;
        const [c]=await consent(tx,org);
        if(c?.id!==consentId.data||!await currentMandate(tx,org,c))return "HELD" as const;
        const existing=await schedule(tx,org,id.data,true);
        if(existing)return existing.actorUserId===scope.userId&&existing.consentId===c.id&&existing.invoiceRevision===rev.data?"RECORDED" as const:"CONFLICT" as const;
        const invoice=await invoiceSnapshot(tx,id.data);
        if(!invoice)return "HELD" as const;
        if(invoice.revision!==rev.data)return "STALE" as const;
        // Copy the locked invoice timestamp in PostgreSQL: JS Date preserves
        // milliseconds, not the full microsecond precision of timestamptz.
        await tx.$executeRaw`INSERT INTO "StripeSandboxAutopaySchedule" ("consentId","providerAccountId","customerAccountId","organizationId","actorUserId","invoiceId","invoiceRevision","amountCents","currency","dueAt")
          SELECT ${c.id}::uuid,${policy.providerAccountId},${scope.customerAccountId}::uuid,${org}::uuid,${scope.userId}::uuid,i."id",${invoice.revision},${invoice.amountCents},i."currency",i."dueAt"
          FROM "CommercialInvoice" i WHERE i."id"=${id.data}::uuid AND i."customerAccountId"=${scope.customerAccountId}::uuid`;
        return "RECORDED" as const;
      });
    },
    async recordNotice(scheduleValue:string,kindValue:SandboxNoticeKind,revisionValue:string){
      const id=paymentUuid.safeParse(scheduleValue),kind=sandboxNoticeKind.safeParse(kindValue),rev=sha.safeParse(revisionValue);if(!id.success||!kind.success||!rev.success)return "INVALID" as const;
      return transaction(async tx=>{
        const org=await access(tx,grants.notice);if(!org)return "DENIED" as const;
        const s=await schedule(tx,org,id.data);if(!s)return "DENIED" as const;
        const [c]=await consent(tx,org);
        const current=await noticeContext(tx,s,c,await invoiceSnapshot(tx,s.invoiceId),await currentMandate(tx,org,c),await now(tx));
        if(!current.kind)return "HELD" as const;
        if(current.kind!==kind.data||current.revision!==rev.data)return "STALE" as const;
        const existing=current.history.find(r=>r.kind===kind.data);
        if(existing)return existing.actorUserId===scope.userId&&existing.revisionSha256===rev.data?"RECORDED" as const:"CONFLICT" as const;
        await tx.$executeRaw`INSERT INTO "StripeSandboxAutopayNotice" ("scheduleId","organizationId","kind","actorUserId","revisionSha256","templateVersion")
          VALUES (${s.id}::uuid,${org}::uuid,${kind.data},${scope.userId}::uuid,${rev.data},'SANDBOX_NOTICE_V1')`;
        return "RECORDED" as const;
      });
    },
    async reviewFailure(scheduleValue:string,revisionValue:string){
      const id=paymentUuid.safeParse(scheduleValue),rev=sha.safeParse(revisionValue);if(!id.success||!rev.success)return "INVALID" as const;
      return transaction(async tx=>{
        const org=await access(tx,grants.followup);if(!org)return "DENIED" as const;
        const s=await schedule(tx,org,id.data);if(!s)return "DENIED" as const;
        const f=await failureContext(tx,s,await invoiceSnapshot(tx,s.invoiceId));
        if(!f)return "NOT_REQUIRED" as const;
        if(!f.independent)return "DENIED" as const;
        if(f.revision!==rev.data)return "STALE" as const;
        if(f.prior)return f.prior.actorUserId===scope.userId?"RECORDED" as const:"CONFLICT" as const;
        await tx.$executeRaw`INSERT INTO "StripeSandboxAutopayFailureFollowupRevision" ("scheduleId","organizationId","actorUserId","invoiceState","revisionSha256") VALUES (${s.id}::uuid,${org}::uuid,${scope.userId}::uuid,${f.invoiceState},${rev.data})`;
        return "RECORDED" as const;
      });
    },
    async recordOutcome(scheduleValue:string,outcomeValue:Outcome){
      const id=paymentUuid.safeParse(scheduleValue),outcome=outcomeSchema.safeParse(outcomeValue);if(!id.success||!outcome.success)return "INVALID" as const;
      return transaction(async tx=>{
        const org=await access(tx,outcome.data==="CANCELLED"?grants.schedule:grants.rehearse);if(!org)return "DENIED" as const;
        const s=await schedule(tx,org,id.data);if(!s)return "DENIED" as const;
        if(s.outcome)return s.outcome===outcome.data&&s.outcomeActorId===scope.userId?"RECORDED" as const:"CONFLICT" as const;
        if(outcome.data!=="CANCELLED"){
          const [c]=await consent(tx,org);
          if(!independent(s,c))return "DENIED" as const;
          if(c?.id!==s.consentId||!await currentMandate(tx,org,c)||s.dueAt>await now(tx)||!matches(s,await invoiceSnapshot(tx,s.invoiceId)))return "HELD" as const;
        }
        await tx.$executeRaw`INSERT INTO "StripeSandboxAutopayOutcome" ("scheduleId","organizationId","actorUserId","outcome") VALUES (${s.id}::uuid,${org}::uuid,${scope.userId}::uuid,${outcome.data})`;
        return "RECORDED" as const;
      });
    },
  };
}
export type SandboxAutopayPage=NonNullable<Awaited<ReturnType<ReturnType<typeof createPostgresStripeSandboxAutopayStore>["page"]>>>;
