import {createHash} from "node:crypto";
import {financialCsv} from "../billing/financial-download";
import {utcDateFilter} from "../billing/utc-date-filter";
import { Prisma } from "@prisma/client";
import type { AuthorizationContext } from "@/lib/security/authorization";
import { db } from "@/lib/db";
import { readClientSettlementDetail, type ClientSettlementDetail } from "../billing/client-financial-document";
import { billingRequestMatchCount,billingRequestMaximumPage,billingRequestPageSize,billingRequestExportLimit,type BillingRequestCounts,type BillingRequestFilter,type BillingRequestScopeFilter } from "../billing/client-support-requests";

export const HELP_SUPPORT_CATEGORIES = ["GENERAL","ACCESS","DOCUMENTS","TRAINING","QUALITY","LABORATORY","REPORTING","TECHNICAL","BILLING"] as const;
export type HelpSupportCategory = (typeof HELP_SUPPORT_CATEGORIES)[number];
export const HELP_SUPPORT_PRIORITIES = ["LOW","NORMAL","HIGH"] as const;
export type HelpSupportPriority = (typeof HELP_SUPPORT_PRIORITIES)[number];

export type HelpSupportRequestRecord = { id: string; status: "OPEN" | "ACKNOWLEDGED" | "CLOSED"; submittedAt: Date };
export type HelpSupportBillingInvoice = { id: string; number: string };
export type BillingTransactionReference = Pick<ClientSettlementDetail, "kind" | "id">;
export type HelpSupportRequestHistoryRecord = HelpSupportRequestRecord & {
  subject: string; category: HelpSupportCategory; priority: HelpSupportPriority; acknowledgedAt: Date | null;
  closedAt: Date | null; customerResolution: string | null; billingInvoice?: HelpSupportBillingInvoice; billingTransaction?: BillingTransactionReference;
};

export type HelpSupportRequestDetail = HelpSupportRequestHistoryRecord & { description: string };

const SAFE_PAGE_CONTEXTS = new Set(["documents","review-queue","administration","records","personnel","training","quality","laboratory","reporting","billing","help"]);

function boundedText(value: string | undefined | null, max: number) {
  const normalized = value?.trim() || "";
  return normalized ? normalized.slice(0, max) : null;
}

export function sanitizeHelpDiagnosticContext(input: { applicationVersion?: string | null; pageContext?: string | null; browserFamily?: string | null; correlationId?: string | null }) {
  const requestedContext = boundedText(input.pageContext, 120);
  return {
    applicationVersion: boundedText(input.applicationVersion, 120),
    pageContext: requestedContext && SAFE_PAGE_CONTEXTS.has(requestedContext) ? requestedContext : null,
    browserFamily: boundedText(input.browserFamily, 120),
    correlationId: boundedText(input.correlationId, 160),
  };
}

type HelpHistoryBillingScope={tx:Prisma.TransactionClient;customerAccountId?:string;invoiceId?:string;transaction?:BillingTransactionReference};
type HelpHistoryActor=Pick<AuthorizationContext,"organizationId"|"userId">;

export async function listOwnHelpSupportRequests(
  context: HelpHistoryActor,
  requestId?: string,
  billing?: HelpHistoryBillingScope,
  before?: string,
): Promise<{ data: HelpSupportRequestHistoryRecord[]; nextBefore: string | null }> {
  const {data,nextBefore}=await readOwnHelpSupportRequests(context,requestId,billing,before);
  return {data,nextBefore};
}

/** The existing support history is the sole source of requester-visible
 * records and published responses. Only the billing worklist adds filters
 * and aggregates; it never creates a parallel case or accesses staff notes. */
export async function listOwnBillingSupportWorklist(context:HelpHistoryActor,billing:HelpHistoryBillingScope,filter:BillingRequestFilter){
  if(!Number.isInteger(filter.page)||filter.page<1||filter.page>billingRequestMaximumPage)throw new HelpSupportRequestValidationError("Invalid request page");
  const {data,counts,invoice,transaction}=await readOwnHelpSupportRequests(context,undefined,billing,undefined,filter);
  if(!counts)throw Error("Billing request counts unavailable");
  return {items:data,counts,matched:billingRequestMatchCount(counts,filter.status),page:filter.page,pageSize:billingRequestPageSize,invoice,transaction,filters:{status:filter.status,search:filter.search,...(filter.start?{start:filter.start}:{}),...(filter.end?{end:filter.end}:{})}};
}

export class BillingSupportExportLimit extends Error {}
/** Metadata only: no original descriptions, published response text, staff
 * notes, diagnostic details, or payment data. */
export function billingSupportRequestCsv(rows:HelpSupportRequestHistoryRecord[]){
  return financialCsv([["Request ID","Subject","Priority","Status","Submitted (UTC)","Acknowledged (UTC)","Closed (UTC)","Published response available","Invoice number","Invoice ID","Transaction kind","Transaction ID"],
    ...rows.map(row=>[row.id,row.subject,row.priority,row.status,row.submittedAt,row.acknowledgedAt,row.closedAt,row.customerResolution===null?"No":"Yes",
      row.billingInvoice?.number,row.billingInvoice?.id,row.billingTransaction?.kind,row.billingTransaction?.id])]);
}
export async function exportOwnBillingSupportWorklist(context:HelpHistoryActor,billing:HelpHistoryBillingScope,filters:BillingRequestScopeFilter,reason:string){
  const {data,counts,invoice,transaction}=await readOwnHelpSupportRequests(context,undefined,billing,undefined,{...filters,page:1},false,true);
  if(!counts||data.length!==billingRequestMatchCount(counts,filters.status))throw Error("Billing request export count mismatch");
  const csv=billingSupportRequestCsv(data),sha256=createHash("sha256").update(csv).digest("hex");
  const [{observedAt}]=await billing.tx.$queryRaw<{observedAt:Date}[]>`SELECT CURRENT_TIMESTAMP AS "observedAt"`;
  await billing.tx.auditEvent.create({data:{organizationId:context.organizationId,actorUserId:context.userId,
    action:"BILLING_REQUEST_REGISTER_EXPORTED",entityType:"Organization",entityId:context.organizationId,reason,newHash:sha256,
    metadata:{status:filters.status,start:filters.start??null,end:filters.end??null,
      searchSha256:filters.search?createHash("sha256").update(filters.search).digest("hex"):null,
      invoiceId:invoice?.id??null,transactionKind:transaction?.kind??null,transactionId:transaction?.id??null,
      invoiceReferencesVisible:Boolean(billing.customerAccountId),rowCount:data.length,observedAt:observedAt.toISOString(),sha256}}});
  return {csv,sha256,rowCount:data.length};
}

/** Exact requester-only detail, using the same financial scope and published
 * response projection as history. Original description is read only here. */
export async function readOwnBillingSupportDetail(context:HelpHistoryActor,billing:HelpHistoryBillingScope,requestId:string):Promise<HelpSupportRequestDetail|null>{
  const {data}=await readOwnHelpSupportRequests(context,requestId,billing,undefined,undefined,true);
  const item=data[0];
  if(!item)return null;
  if(typeof item.description!=="string")throw Error("Billing request detail unavailable");
  return {...item,description:item.description};
}

async function readOwnHelpSupportRequests(
  context:HelpHistoryActor,requestId?:string,billing?:HelpHistoryBillingScope,before?:string,worklist?:BillingRequestFilter,detail=false,exporting=false,
):Promise<{data:(HelpSupportRequestHistoryRecord & {description?:string})[];nextBefore:string|null;counts?:BillingRequestCounts;invoice:HelpSupportBillingInvoice|null;transaction:BillingTransactionReference|null}>{
  if(detail&&(!requestId||!billing||worklist||before))throw new HelpSupportRequestValidationError("Invalid exact billing request");
  const client = billing?.tx ?? db;
  let invoice:HelpSupportBillingInvoice|null=null;
  if (billing?.invoiceId) {
    if(!billing.customerAccountId)throw new HelpSupportInvoiceUnavailable();
    const [verifiedInvoice] = await client.$queryRaw<HelpSupportBillingInvoice[]>`
      SELECT "id","invoiceNumber"::text AS number FROM "CommercialInvoice" WHERE "id"=${billing.invoiceId}::uuid
        AND "customerAccountId"=${billing.customerAccountId}::uuid AND "issuedAt" IS NOT NULL AND "status" IN ('ISSUED','VOIDED')
    `;
    if (!verifiedInvoice) throw new HelpSupportInvoiceUnavailable();
    invoice=verifiedInvoice;
  }
  let transaction:BillingTransactionReference|null=null;
  if(billing?.transaction){
    if(!billing.customerAccountId||!invoice||(!worklist&&!detail))throw new HelpSupportInvoiceUnavailable();
    const verified=await readClientSettlementDetail(billing.tx,billing.customerAccountId,billing.transaction,invoice.id);
    if(!verified)throw new HelpSupportInvoiceUnavailable();
    transaction={kind:verified.kind,id:verified.id};
  }
  const invoiceAccess=billing?.customerAccountId;
  // Literal search across the requesting user's subject and request reference,
  // plus invoice and transaction identifiers only when the current billing scope permits them.
  const search=worklist?.search??"";
  const requestReferenceSearch=/^[0-9a-f-]{8,36}$/i.test(search);
  const baseScope=Prisma.sql`"organizationId"=${context.organizationId}::uuid AND "submittedByUserId"=${context.userId}::uuid
    ${detail||worklist||billing?.invoiceId?Prisma.sql`AND request."category" = 'BILLING'`:Prisma.empty}
    ${billing?.invoiceId?Prisma.sql`AND request."billingInvoiceId" = ${billing.invoiceId}::uuid`:Prisma.empty}
    ${transaction?.kind==="receipt"?Prisma.sql`AND request."billingPaymentId" = ${transaction.id}::uuid`
      :transaction?.kind==="credit"?Prisma.sql`AND request."billingCreditId" = ${transaction.id}::uuid`:Prisma.empty}
    ${worklist?utcDateFilter(Prisma.sql`request."submittedAt"`,worklist):Prisma.empty}
    ${search?Prisma.sql`AND (strpos(lower(request.subject),lower(${search}))>0 ${requestReferenceSearch?Prisma.sql`OR strpos(lower(request.id::text),lower(${search}))=1`:Prisma.empty}
      ${invoiceAccess?Prisma.sql`OR EXISTS(SELECT 1 FROM "CommercialInvoice" i WHERE i.id=request."billingInvoiceId"
        AND i."customerAccountId"=${invoiceAccess}::uuid AND i."issuedAt" IS NOT NULL AND i.status IN ('ISSUED','VOIDED')
        AND (i."invoiceNumber"::text=${search} OR (${requestReferenceSearch} AND (strpos(lower(request."billingPaymentId"::text),lower(${search}))=1 OR strpos(lower(request."billingCreditId"::text),lower(${search}))=1))))`:Prisma.empty})`:Prisma.empty}`;
  const scope=Prisma.sql`${baseScope}
    ${worklist?.status==="ACTIVE"?Prisma.sql`AND request.status IN ('OPEN','ACKNOWLEDGED')`
      :worklist&&worklist.status!=="ALL"?Prisma.sql`AND request.status::text=${worklist.status}`:Prisma.empty}`;
  let counts:BillingRequestCounts|undefined;
  if(worklist){
    [counts]=await client.$queryRaw<BillingRequestCounts[]>(Prisma.sql`
      SELECT count(*) FILTER(WHERE request.status='OPEN')::int AS open,
        count(*) FILTER(WHERE request.status='ACKNOWLEDGED')::int AS acknowledged,
        count(*) FILTER(WHERE request.status='CLOSED')::int AS closed,count(*)::int AS total
      FROM "HelpSupportRequest" request WHERE ${baseScope}`);
  }
  if(exporting&&(!worklist||!counts||billingRequestMatchCount(counts,worklist.status)>billingRequestExportLimit))
    throw new BillingSupportExportLimit("More than 10,000 requests match. Narrow the filters before exporting.");
  // Resolve the cursor only inside the same requester and invoice scope.
  if (before) {
    const [anchor] = await client.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT request."id" FROM "HelpSupportRequest" request WHERE ${scope} AND request."id" = ${before}::uuid
    `);
    if (!anchor) throw new HelpSupportHistoryCursorUnavailable();
  }
  const results = await client.$queryRaw<(Omit<HelpSupportRequestHistoryRecord, "billingInvoice" | "billingTransaction"> & {
    billingInvoice?: HelpSupportBillingInvoice | null; billingTransaction?: BillingTransactionReference | null; description?: string;
  })[]>(Prisma.sql`
    SELECT "id","subject","category","priority","status"::text AS "status","submittedAt","acknowledgedAt","closedAt",
      ${exporting?Prisma.sql`CASE WHEN EXISTS(SELECT 1 FROM "BillingSupportResolution" resolution WHERE resolution."requestId"=request.id) THEN 'AVAILABLE' ELSE NULL END`:
        Prisma.sql`(SELECT resolution."message" FROM "BillingSupportResolution" resolution WHERE resolution."requestId"=request.id)`} AS "customerResolution"
    ${detail?Prisma.sql`, request."description"`:Prisma.empty}
    ${invoiceAccess ? Prisma.sql`,
      (SELECT jsonb_build_object('id', invoice."id", 'number', invoice."invoiceNumber"::text)
       FROM "CommercialInvoice" invoice
       WHERE invoice."id" = request."billingInvoiceId" AND request."category" = 'BILLING'
         AND invoice."customerAccountId" = ${invoiceAccess}::uuid
         AND invoice."issuedAt" IS NOT NULL AND invoice."status" IN ('ISSUED', 'VOIDED')) AS "billingInvoice",
      CASE WHEN request."billingPaymentId" IS NOT NULL THEN jsonb_build_object('kind','receipt','id',request."billingPaymentId")
      WHEN request."billingCreditId" IS NOT NULL THEN jsonb_build_object('kind','credit','id',request."billingCreditId")
      ELSE NULL END AS "billingTransaction"
    ` : Prisma.empty}
    FROM "HelpSupportRequest" request
    WHERE ${scope}
    ${requestId ? Prisma.sql`AND request."id" = ${requestId}::uuid` : Prisma.empty}
    ${before ? Prisma.sql`AND EXISTS (
      SELECT 1 FROM "HelpSupportRequest" anchor
      WHERE anchor."id" = ${before}::uuid
        AND anchor."organizationId" = request."organizationId" AND anchor."submittedByUserId" = request."submittedByUserId"
        ${billing?.invoiceId ? Prisma.sql`AND anchor."category" = 'BILLING' AND anchor."billingInvoiceId" = ${billing.invoiceId}::uuid` : Prisma.empty}
        AND (request."submittedAt" < anchor."submittedAt" OR
          (request."submittedAt" = anchor."submittedAt" AND request."id" > anchor."id"))
    )` : Prisma.empty}
    ORDER BY "submittedAt" DESC, "id"
    ${detail?Prisma.sql`LIMIT 1`:exporting?Prisma.sql`LIMIT ${billingRequestExportLimit+1}`:worklist?Prisma.sql`LIMIT ${billingRequestPageSize} OFFSET ${(worklist.page-1)*billingRequestPageSize}`:Prisma.sql`LIMIT 101`}
  `);
  const page = worklist?results:results.slice(0,100);
  return {
    data: page.map(({ billingInvoice, billingTransaction, ...item }) => billingInvoice ? { ...item, billingInvoice, ...(billingTransaction ? { billingTransaction } : {}) } : item),
    nextBefore: !worklist&&results.length > 100 ? page[page.length - 1].id : null,
    counts,invoice,transaction,
  };
}

export async function createHelpSupportRequest(
  context: Pick<AuthorizationContext, "organizationId" | "userId">,
  input: {
    subject: string;
    description: string;
    category: HelpSupportCategory;
    priority: HelpSupportPriority;
    submissionKey?: string;
    applicationVersion?: string | null;
    pageContext?: string | null;
    browserFamily?: string | null;
    correlationId?: string | null;
  },
  invoice?: { id: string; customerAccountId: string; tx: Prisma.TransactionClient; transaction?: BillingTransactionReference },
): Promise<HelpSupportRequestRecord & { replayed: boolean }> {
  const subject = input.subject.trim();
  const description = input.description.trim();
  if (subject.length < 3 || subject.length > 200) throw new HelpSupportRequestValidationError("Subject must be 3-200 characters");
  if (description.length < 10 || description.length > 4000) throw new HelpSupportRequestValidationError("Description must be 10-4000 characters");
  if (!HELP_SUPPORT_CATEGORIES.includes(input.category)) throw new HelpSupportRequestValidationError("Unsupported support category");
  if (!HELP_SUPPORT_PRIORITIES.includes(input.priority)) throw new HelpSupportRequestValidationError("Unsupported support priority");

  const diagnostic = sanitizeHelpDiagnosticContext(input);
  async function save(tx: Prisma.TransactionClient) {
    if (invoice) {
      const [authorizedInvoice] = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "CommercialInvoice"
        WHERE "id" = ${invoice.id}::uuid AND "customerAccountId" = ${invoice.customerAccountId}::uuid
          AND "issuedAt" IS NOT NULL AND "status" IN ('ISSUED', 'VOIDED')
      `;
      if (!authorizedInvoice || (invoice.transaction && input.category !== "BILLING")) throw new HelpSupportInvoiceUnavailable();
      if (invoice.transaction && !await readClientSettlementDetail(tx, invoice.customerAccountId, invoice.transaction, invoice.id))
        throw new HelpSupportInvoiceUnavailable();
    }
    const paymentId = invoice?.transaction?.kind === "receipt" ? invoice.transaction.id : null;
    const creditId = invoice?.transaction?.kind === "credit" ? invoice.transaction.id : null;
    const rows = await tx.$queryRaw<HelpSupportRequestRecord[]>(Prisma.sql`
      INSERT INTO "HelpSupportRequest" (
        "id","organizationId","submittedByUserId","subject","description","category","priority",
        "applicationVersion","pageContext","browserFamily","correlationId","billingInvoiceId","submissionKey","billingPaymentId","billingCreditId"
      ) VALUES (
        gen_random_uuid(),${context.organizationId}::uuid,${context.userId}::uuid,
        ${subject},${description},${input.category},${input.priority},
        ${diagnostic.applicationVersion},${diagnostic.pageContext},${diagnostic.browserFamily},${diagnostic.correlationId},
        ${invoice?.id ?? null}::uuid,${input.submissionKey ?? null}::uuid,${paymentId}::uuid,${creditId}::uuid
      )
      ON CONFLICT ("organizationId", "submittedByUserId", "submissionKey") DO NOTHING
      RETURNING "id","status"::text AS "status","submittedAt"
    `);
    const row = rows[0];
    if (!row) {
      const [existing] = await tx.$queryRaw<HelpSupportRequestRecord[]>`
        SELECT "id","status"::text AS "status","submittedAt"
        FROM "HelpSupportRequest"
        WHERE "organizationId" = ${context.organizationId}::uuid AND "submittedByUserId" = ${context.userId}::uuid
          AND "submissionKey" = ${input.submissionKey ?? null}::uuid
          AND "subject" = ${subject} AND "description" = ${description}
          AND "category" = ${input.category} AND "priority" = ${input.priority}
          AND "applicationVersion" IS NOT DISTINCT FROM ${diagnostic.applicationVersion}::text
          AND "pageContext" IS NOT DISTINCT FROM ${diagnostic.pageContext}::text
          AND "browserFamily" IS NOT DISTINCT FROM ${diagnostic.browserFamily}::text
          AND "correlationId" IS NOT DISTINCT FROM ${diagnostic.correlationId}::text
          AND "billingInvoiceId" IS NOT DISTINCT FROM ${invoice?.id ?? null}::uuid
          AND "billingPaymentId" IS NOT DISTINCT FROM ${paymentId}::uuid
          AND "billingCreditId" IS NOT DISTINCT FROM ${creditId}::uuid
      `;
      if (!existing) throw new HelpSupportSubmissionConflict();
      return { ...existing, replayed: true };
    }

    await tx.auditEvent.create({
      data: {
        organizationId: context.organizationId,
        actorUserId: context.userId,
        action: "HELP_SUPPORT_REQUEST_SUBMITTED",
        entityType: "HelpSupportRequest",
        entityId: row.id,
        metadata: {
          category: input.category,
          priority: input.priority,
          pageContext: diagnostic.pageContext,
          applicationVersion: diagnostic.applicationVersion,
          correlationIdPresent: Boolean(diagnostic.correlationId),
          ...(invoice ? { billingInvoiceId: invoice.id } : {}),
          ...(invoice?.transaction ? { billingTransaction: invoice.transaction } : {}),
        },
      },
    });
    return { ...row, replayed: false };
  }
  return invoice ? save(invoice.tx) : db.$transaction(save);
}

export class HelpSupportRequestValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HelpSupportRequestValidationError";
  }
}

export class HelpSupportInvoiceUnavailable extends Error {}

export class HelpSupportSubmissionConflict extends Error {}

export class HelpSupportHistoryCursorUnavailable extends Error {}
