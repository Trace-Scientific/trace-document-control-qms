import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { SubscriptionConflictError, SubscriptionValidationError, writePlatformAudit } from "./subscriptions";

export const collectionDispositions = ["CONTACT_PLANNED", "AWAITING_CUSTOMER", "DISPUTE_REVIEW", "INTERNAL_REVIEW"] as const;
export const collectionViews = ["attention", "scheduled", "outstanding", "history"] as const;
export const collectionFilter = z.object({
  customerAccountId: z.string().uuid().optional(), currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  search: z.string().trim().min(1).max(120).optional(), view: z.enum(collectionViews).default("attention"),
  focus: z.enum(["all", "mine", "unassigned"]).default("all"),
  page: z.coerce.number().int().min(1).max(200).default(1), format: z.literal("csv").optional(),
}).strict();
export const collectionDetail = z.object({ invoiceId: z.string().uuid(), before: z.coerce.number().int().positive().max(2147483647).optional() }).strict();
export const collectionReview = z.object({
  invoiceId: z.string().uuid(), expectedSequence: z.number().int().nonnegative().max(2147483646),
  snapshotHash: z.string().regex(/^[a-f0-9]{64}$/), submissionKey: z.string().uuid(),
  ownerMembershipId: z.string().uuid().optional(),
  disposition: z.enum(collectionDispositions), followUpAt: z.iso.datetime(), reason: z.string().trim().min(1).max(1000),
}).strict();
type Filter = z.infer<typeof collectionFilter>;
type ReviewInput = z.infer<typeof collectionReview>;
type Review = { id: string; sequence: number; snapshotHash: string; disposition: typeof collectionDispositions[number]; followUpAt: string | Date; recordedAt: string | Date; ownerMembershipId: string | null; ownerName: string | null; ownerEligible: boolean };
type StoredReview = Review & { invoiceId: string; actorIdentityId: string; actorMembershipId: string; reason: string };
type Settlement = { net: string; evidence: unknown };
export type CollectionFacts = {
  id: string; customerAccountId: string; customerCode: string; customerName: string; invoiceNumber: string;
  status: string; currency: string; amountCents: number; issuedAt: Date; dueAt: Date;
  payments: Settlement; credits: Settlement; latestReview: Review | null;
};
export class CollectionNotFound extends Error {}
const pageSize = 50;
const maxRows = 10_000;
export function describeCollection(row: CollectionFacts, asOf: Date) {
  const { latestReview, customerCode, customerName, payments, credits, ...facts } = row;
  const snapshotHash = createHash("sha256").update(JSON.stringify({ ...facts, payments, credits })).digest("hex");
  const balance = row.status === "ISSUED" ? BigInt(row.amountCents) - BigInt(payments.net) - BigInt(credits.net) : 0n;
  const overdue = balance > 0n && row.dueAt.toISOString().slice(0, 10) < asOf.toISOString().slice(0, 10);
  const state = balance <= 0n ? "NO_BALANCE" : latestReview ? latestReview.snapshotHash !== snapshotHash ? "EVIDENCE_CHANGED" :
    latestReview.ownerMembershipId === null ? "OWNER_UNASSIGNED" : !latestReview.ownerEligible ? "OWNER_UNAVAILABLE" :
    new Date(latestReview.followUpAt) <= asOf ? "DUE" : "SCHEDULED" : overdue ? "NEEDS_REVIEW" : "CURRENT";
  return { ...facts, customerCode, customerName, balanceCents: balance.toString(), overdue, state, snapshotHash, latestReview };
}
export type CollectionRow = ReturnType<typeof describeCollection>;
export function collectionMatches(row: CollectionRow, view: Filter["view"]) {
  if (view === "history") return !!row.latestReview;
  if (view === "outstanding") return BigInt(row.balanceCents) > 0n;
  if (view === "scheduled") return row.state === "SCHEDULED";
  return ["EVIDENCE_CHANGED", "DUE", "NEEDS_REVIEW", "OWNER_UNASSIGNED", "OWNER_UNAVAILABLE"].includes(row.state);
}

export function collectionOwnerMatches(row: CollectionRow, focus: Filter["focus"], membershipId: string) {
  const owner = row.latestReview;
  if (focus === "mine") return owner?.ownerMembershipId === membershipId && owner.ownerEligible;
  if (focus === "unassigned") return !owner?.ownerMembershipId || !owner.ownerEligible;
  return true;
}

async function eligibleCollectionOwners(tx: Prisma.TransactionClient) {
  return tx.$queryRaw<{ id: string; name: string }[]>`
    SELECT pm."id",concat_ws(' ',u."firstName",u."lastName") AS "name"
    FROM "PlatformMembership" pm JOIN "PlatformIdentity" pi ON pi."id"=pm."identityId"
    JOIN "User" u ON u."id"=pi."sourceUserId"
    WHERE commercial_collection_owner_eligible(pm."id")
    ORDER BY "name",pm."id"
  `;
}

async function loadRows(tx: Prisma.TransactionClient, filter: Partial<Filter>, invoiceId?: string) {
  const [{ asOf }] = await tx.$queryRaw<{ asOf: Date }[]>`SELECT CURRENT_TIMESTAMP AS "asOf"`;
  const rows = await tx.$queryRaw<CollectionFacts[]>(Prisma.sql`
    WITH candidates AS (
      SELECT i.*, a."accountCode" AS "customerCode", a."displayName" AS "customerName"
      FROM "CommercialInvoice" i JOIN "CustomerAccount" a ON a."id"=i."customerAccountId"
      WHERE i."issuedAt" IS NOT NULL AND (i."status"='ISSUED' OR EXISTS
        (SELECT 1 FROM "CommercialInvoiceCollectionReview" r WHERE r."invoiceId"=i."id"))
      ${filter.customerAccountId ? Prisma.sql`AND i."customerAccountId"=${filter.customerAccountId}::uuid` : Prisma.empty}
      ${filter.currency ? Prisma.sql`AND i."currency"=${filter.currency}` : Prisma.empty}
      ${filter.search ? Prisma.sql`AND (position(lower(${filter.search}) in lower(i."invoiceNumber"::text))>0 OR
        position(lower(${filter.search}) in lower(a."accountCode"))>0 OR position(lower(${filter.search}) in lower(a."displayName"))>0)` : Prisma.empty}
      ${invoiceId ? Prisma.sql`AND i."id"=${invoiceId}::uuid` : Prisma.empty}
      ORDER BY i."dueAt" ASC,i."id" LIMIT ${maxRows + 1}
    )
    SELECT i."id",i."customerAccountId",i."customerCode",i."customerName",i."invoiceNumber"::text AS "invoiceNumber",
      i."status",i."currency",i."baseAmountCents" AS "amountCents",i."issuedAt",i."dueAt",p.data AS payments,c.data AS credits,
      (SELECT jsonb_build_object('id',r."id",'sequence',r."sequence",'snapshotHash',r."snapshotHash",'disposition',r."disposition",
        'followUpAt',r."followUpAt",'recordedAt',r."recordedAt",'ownerMembershipId',r."ownerMembershipId",
        'ownerName',CASE WHEN ou."id" IS NOT NULL THEN concat_ws(' ',ou."firstName",ou."lastName") END,
        'ownerEligible',commercial_collection_owner_eligible(r."ownerMembershipId")) FROM "CommercialInvoiceCollectionReview" r
        LEFT JOIN "PlatformMembership" om ON om."id"=r."ownerMembershipId"
        LEFT JOIN "PlatformIdentity" oi ON oi."id"=om."identityId"
        LEFT JOIN "User" ou ON ou."id"=oi."sourceUserId"
        WHERE r."invoiceId"=i."id" ORDER BY r."sequence" DESC LIMIT 1) AS "latestReview"
    FROM candidates i
    CROSS JOIN LATERAL (SELECT jsonb_build_object('net',COALESCE(sum(p."amountCents") FILTER (WHERE r."id" IS NULL),0)::text,
      'evidence',COALESCE(jsonb_agg(jsonb_build_array(p."id",p."amountCents",r."id") ORDER BY p."id"),'[]'::jsonb)) AS data
      FROM "CommercialPayment" p LEFT JOIN "CommercialPaymentReversal" r ON r."paymentId"=p."id" WHERE p."invoiceId"=i."id") p
    CROSS JOIN LATERAL (SELECT jsonb_build_object('net',COALESCE(sum(c."amountCents") FILTER (WHERE r."id" IS NULL),0)::text,
      'evidence',COALESCE(jsonb_agg(jsonb_build_array(c."id",c."amountCents",r."id") ORDER BY c."id"),'[]'::jsonb)) AS data
      FROM "CommercialInvoiceCredit" c LEFT JOIN "CommercialCreditReversal" r ON r."creditId"=c."id" WHERE c."invoiceId"=i."id") c
    ORDER BY i."dueAt",i."id"
  `);
  if (rows.length > maxRows) throw new SubscriptionValidationError("Too many invoices; narrow the customer, currency or search filters");
  return { asOf, rows: rows.map(row => describeCollection(row, asOf)) };
}
export async function readCollections(tx: Prisma.TransactionClient, context: PlatformAuthorizationContext, filter: Filter) {
  requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
  if (filter.customerAccountId && !(await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "CustomerAccount" WHERE "id"=${filter.customerAccountId}::uuid`).length)
    throw new CollectionNotFound("Customer not found");
  const { asOf, rows } = await loadRows(tx, filter);
  const selected = rows.filter(row => collectionMatches(row, filter.view) && collectionOwnerMatches(row, filter.focus, context.platformMembershipId));
  const byCurrency = new Map<string, bigint>();
  for (const row of selected) byCurrency.set(row.currency, (byCurrency.get(row.currency) ?? 0n) + BigInt(row.balanceCents));
  return { asOf: asOf.toISOString(), total: selected.length, page: filter.page, pageSize,
    totals: [...byCurrency].map(([currency, amount]) => ({ currency, balanceCents: amount.toString() })),
    rows: filter.format ? selected : selected.slice((filter.page - 1) * pageSize, filter.page * pageSize) };
}
export type CollectionReport = Awaited<ReturnType<typeof readCollections>>;
export function collectionCsv(report: CollectionReport) {
  return [["Observed UTC","Customer code","Customer name","Invoice number","Currency","Balance cents","Due UTC","State","Latest disposition","Follow-up UTC","Responsible operator","Owner eligible"],
    ...report.rows.map(row => [report.asOf,row.customerCode,row.customerName,row.invoiceNumber,row.currency,row.balanceCents,
      new Date(row.dueAt).toISOString(),row.state,row.latestReview?.disposition,row.latestReview ? new Date(row.latestReview.followUpAt).toISOString() : null,row.latestReview?.ownerName,row.latestReview?.ownerMembershipId ? row.latestReview.ownerEligible ? "Yes" : "No" : "Unassigned"])];
}
async function exactRow(tx: Prisma.TransactionClient, invoiceId: string) {
  const { asOf, rows } = await loadRows(tx, {}, invoiceId);
  if (!rows[0]) throw new CollectionNotFound("Invoice not available for collection review");
  return { row: rows[0], asOf };
}
export async function readCollectionHistory(tx: Prisma.TransactionClient, context: PlatformAuthorizationContext, invoiceId: string, before?: number) {
  requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
  const { row } = await exactRow(tx, invoiceId);
  const history = await tx.$queryRaw<StoredReview[]>(Prisma.sql`SELECT r."id",r."sequence",r."snapshotHash",r."disposition",r."followUpAt",r."recordedAt",r."reason",r."actorIdentityId",r."actorMembershipId",r."invoiceId",r."ownerMembershipId",
    CASE WHEN u."id" IS NOT NULL THEN concat_ws(' ',u."firstName",u."lastName") END AS "ownerName",
    commercial_collection_owner_eligible(r."ownerMembershipId") AS "ownerEligible"
    FROM "CommercialInvoiceCollectionReview" r
    LEFT JOIN "PlatformMembership" pm ON pm."id"=r."ownerMembershipId"
    LEFT JOIN "PlatformIdentity" pi ON pi."id"=pm."identityId"
    LEFT JOIN "User" u ON u."id"=pi."sourceUserId"
    WHERE r."invoiceId"=${invoiceId}::uuid
    ${before ? Prisma.sql`AND r."sequence"<${before}` : Prisma.empty} ORDER BY r."sequence" DESC LIMIT 51`);
  return { row, rows: history.slice(0, 50), nextBefore: history.length > 50 ? history[49].sequence : null,
    currentMembershipId: context.platformMembershipId,
    ownerOptions: context.grants.includes("platform.subscription.manage") && BigInt(row.balanceCents)>0n ? await eligibleCollectionOwners(tx) : [] };
}
export type CollectionHistory = Awaited<ReturnType<typeof readCollectionHistory>>;
export async function recordCollectionReview(tx: Prisma.TransactionClient, context: PlatformAuthorizationContext, input: ReviewInput) {
  requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
  requirePlatformAuthorization(context, { permission: "platform.subscription.manage" });
  await tx.$queryRaw`SELECT "id" FROM "CommercialInvoice" WHERE "id"=${input.invoiceId}::uuid FOR UPDATE`;
  const ownerMembershipId=input.ownerMembershipId??context.platformMembershipId;
  const [previous] = await tx.$queryRaw<StoredReview[]>`SELECT * FROM "CommercialInvoiceCollectionReview" WHERE "submissionKey"=${input.submissionKey}::uuid`;
  if (previous) {
    if (previous.invoiceId !== input.invoiceId || previous.actorIdentityId !== context.platformIdentityId ||
      previous.actorMembershipId !== context.platformMembershipId || previous.snapshotHash !== input.snapshotHash ||
      previous.sequence !== input.expectedSequence + 1 || previous.disposition !== input.disposition ||
      (previous.ownerMembershipId !== ownerMembershipId && !(previous.ownerMembershipId === null && input.ownerMembershipId === undefined)) ||
      previous.reason !== input.reason || new Date(previous.followUpAt).toISOString() !== new Date(input.followUpAt).toISOString())
      throw new SubscriptionConflictError("Collection submission key already used");
    return { id: previous.id, sequence: previous.sequence };
  }
  const { row, asOf } = await exactRow(tx, input.invoiceId);
  if (BigInt(row.balanceCents) <= 0n || row.snapshotHash !== input.snapshotHash || (row.latestReview?.sequence ?? 0) !== input.expectedSequence)
    throw new SubscriptionConflictError("Invoice evidence or review changed; refresh before recording");
  if (new Date(input.followUpAt) <= asOf) throw new SubscriptionValidationError("Follow-up must be in the future");
  const [owner]=await tx.$queryRaw<{eligible:boolean}[]>`SELECT commercial_collection_owner_eligible(${ownerMembershipId}::uuid) AS eligible`;
  if(!owner.eligible)throw new SubscriptionValidationError("Select an active operator with billing review and management access");
  const [saved] = await tx.$queryRaw<{ id: string; sequence: number }[]>`INSERT INTO "CommercialInvoiceCollectionReview"
    ("invoiceId","sequence","snapshotHash","submissionKey","disposition","followUpAt","reason","actorIdentityId","actorMembershipId","ownerMembershipId")
    VALUES (${input.invoiceId}::uuid,${input.expectedSequence + 1},${input.snapshotHash},${input.submissionKey}::uuid,
      ${input.disposition},${new Date(input.followUpAt)}::timestamptz,${input.reason},${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,${ownerMembershipId}::uuid)
    ON CONFLICT DO NOTHING RETURNING "id","sequence"`;
  if (!saved) throw new SubscriptionConflictError("Collection review already recorded; refresh");
  await writePlatformAudit(tx, context, "billing.invoice.collection_review.recorded", "CommercialInvoice", input.invoiceId,
    input.reason, { reviewId: saved.id, sequence: saved.sequence, snapshotHash: input.snapshotHash, disposition: input.disposition, followUpAt: input.followUpAt, ownerMembershipId });
  return saved;
}
