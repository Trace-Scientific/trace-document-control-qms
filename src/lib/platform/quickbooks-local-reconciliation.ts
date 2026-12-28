import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { SubscriptionConflictError, SubscriptionValidationError, writePlatformAudit } from "./subscriptions";

const pageSize = 50;
export const reconciliationLimit = 10_000;
export class LocalReconciliationNotFound extends Error {}
export const reconciliationInput = z.object({
  connectionId: z.string().uuid(), customerAccountId: z.string().uuid().optional(),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  view: z.enum(["all", "attention", "follow-up"]).default("attention"),
  page: z.coerce.number().int().min(1).max(200).default(1), format: z.literal("csv").optional(),
}).strict();
type Filter = z.infer<typeof reconciliationInput>;
export const reconciliationReviewInput = z.object({
  connectionId: z.string().uuid(), invoiceId: z.string().uuid(), snapshotHash: z.string().regex(/^[a-f0-9]{64}$/),
  expectedSequence: z.number().int().nonnegative().max(2147483646), submissionKey: z.string().uuid(),
  disposition: z.enum(["OBSERVED", "FOLLOW_UP"]), followUpAt: z.iso.datetime().nullable(),
  reason: z.string().trim().min(1).max(1000),
}).strict().refine(input => (input.disposition === "FOLLOW_UP") === (input.followUpAt !== null));
type ReviewInput = z.infer<typeof reconciliationReviewInput>;

type Settlement = {
  net: string; mappedNet: string; unmappedCount: number; reversedMappedCount: number;
  evidence: unknown;
};
type Review = { id: string; sequence: number; snapshotHash: string; disposition: "OBSERVED" | "FOLLOW_UP"; followUpAt: Date | null; recordedAt: Date };
type StoredReview = Review & { actorIdentityId: string; actorMembershipId: string; reason: string; connectionId: string; invoiceId: string };
type Job = { status: string; expired: boolean; evidence: unknown };
type RawRow = {
  id: string; customerAccountId: string; customerCode: string; invoiceNumber: string;
  status: string; currency: string; amountCents: number;
  customerMapped: boolean; invoiceMapped: boolean; customerEvidence: unknown; invoiceEvidence: unknown;
  payments: Settlement; credits: Settlement; invoiceJob: Job | null; customerJob: Job | null;
  latestReview: Review | null;
};
export function describeReconciliation(row: RawRow, connectionId: string, asOf: Date) {
  const flags: string[] = [];
  if (!row.customerMapped) flags.push("CUSTOMER_MAPPING_MISSING");
  if (row.status === "ISSUED" && !row.invoiceMapped) flags.push("INVOICE_MAPPING_MISSING");
  if (row.status !== "ISSUED" && row.invoiceMapped) flags.push("NON_ISSUED_INVOICE_MAPPED");
  if (!row.invoiceMapped && (BigInt(row.credits.mappedNet) !== 0n || row.credits.reversedMappedCount > 0)) flags.push("CREDIT_WITHOUT_INVOICE_MAPPING");
  if (row.payments.unmappedCount > 0) flags.push("LOCAL_PAYMENT_UNMAPPED");
  if (row.credits.unmappedCount > 0) flags.push("LOCAL_CREDIT_UNMAPPED");
  if (row.payments.reversedMappedCount > 0) flags.push("MAPPED_PAYMENT_REVERSED_LOCALLY");
  if (row.credits.reversedMappedCount > 0) flags.push("MAPPED_CREDIT_REVERSED_LOCALLY");
  for (const [prefix, job, mapped] of [["INVOICE", row.invoiceJob, row.invoiceMapped], ["CUSTOMER", row.customerJob, row.customerMapped]] as const) {
    if (job?.status === "SUCCEEDED" && !mapped) flags.push(prefix + "_EXPORT_SUCCESS_WITHOUT_MAPPING");
    if (job?.status === "FAILED" || job?.status === "REVIEW_REQUIRED" || job?.expired) flags.push(prefix + "_EXPORT_NEEDS_REVIEW");
  }
  const { latestReview, ...facts } = row;
  // Only the hash leaves the server. Include exact local record/mapping/job evidence, not observation time.
  const snapshotHash = createHash("sha256").update(JSON.stringify({ connectionId, facts })).digest("hex");
  const current = latestReview?.snapshotHash === snapshotHash;
  const reviewState = !latestReview ? "NOT_REVIEWED" : !current ? "STALE" :
    latestReview.disposition === "OBSERVED" ? "OBSERVED" :
      new Date(latestReview.followUpAt!).getTime() <= asOf.getTime() ? "OVERDUE" : "FOLLOW_UP";
  const invoiced = row.status === "ISSUED" ? BigInt(row.amountCents) : 0n;
  return {
    id: row.id, customerAccountId: row.customerAccountId, customerCode: row.customerCode, invoiceNumber: row.invoiceNumber,
    status: row.status, currency: row.currency, amountCents: row.amountCents,
    customerMapped: row.customerMapped, invoiceMapped: row.invoiceMapped,
    invoiceJobStatus: row.invoiceJob?.status ?? null, customerJobStatus: row.customerJob?.status ?? null,
    paymentCents: row.payments.net, mappedPaymentCents: row.payments.mappedNet,
    creditCents: row.credits.net, mappedCreditCents: row.credits.mappedNet,
    unmappedPaymentCents: (BigInt(row.payments.net) - BigInt(row.payments.mappedNet)).toString(),
    unmappedCreditCents: (BigInt(row.credits.net) - BigInt(row.credits.mappedNet)).toString(),
    balanceCents: (invoiced - BigInt(row.payments.net) - BigInt(row.credits.net)).toString(),
    unmappedPayments: row.payments.unmappedCount, unmappedCredits: row.credits.unmappedCount,
    reversedMappedPayments: row.payments.reversedMappedCount, reversedMappedCredits: row.credits.reversedMappedCount,
    flags, snapshotHash, reviewState, latestReview,
  };
}
export type ReconciliationRow = ReturnType<typeof describeReconciliation>;

async function requireScope(tx: Prisma.TransactionClient, connectionId: string, customerAccountId?: string) {
  const connection = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "CommercialAccountingConnection" WHERE "id"=${connectionId}::uuid
      AND "provider"='QUICKBOOKS_ONLINE' AND "environment"='SANDBOX'`;
  if (!connection.length) throw new LocalReconciliationNotFound("Accounting scope unavailable");
  if (customerAccountId) {
    const customer = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "CustomerAccount" WHERE "id"=${customerAccountId}::uuid`;
    if (!customer.length) throw new LocalReconciliationNotFound("Accounting scope unavailable");
  }
}

async function snapshot(tx: Prisma.TransactionClient, filter: Filter, invoiceId?: string) {
  const c = filter.connectionId;
  const rows = await tx.$queryRaw<RawRow[]>(Prisma.sql`
    WITH candidates AS (
      SELECT i.*, a."accountCode" AS "customerCode",
        cm."connectionId" IS NOT NULL AS "customerMapped", im."connectionId" IS NOT NULL AS "invoiceMapped",
        to_jsonb(cm) AS "customerEvidence", to_jsonb(im) AS "invoiceEvidence",
        CASE WHEN ij."id" IS NULL THEN NULL ELSE jsonb_build_object('status',ij."status",
          'expired',COALESCE(ij."leaseExpiresAt"<=CURRENT_TIMESTAMP,false),'evidence',to_jsonb(ij)) END AS "invoiceJob",
        CASE WHEN cj."id" IS NULL THEN NULL ELSE jsonb_build_object('status',cj."status",
          'expired',COALESCE(cj."leaseExpiresAt"<=CURRENT_TIMESTAMP,false),'evidence',to_jsonb(cj)) END AS "customerJob"
      FROM "CommercialInvoice" i JOIN "CustomerAccount" a ON a."id"=i."customerAccountId"
      LEFT JOIN "CommercialAccountingCustomerMap" cm ON cm."connectionId"=${c}::uuid AND cm."customerAccountId"=a."id"
      LEFT JOIN "CommercialAccountingInvoiceMap" im ON im."connectionId"=${c}::uuid AND im."invoiceId"=i."id"
      LEFT JOIN "CommercialAccountingSyncJob" ij ON ij."connectionId"=${c}::uuid AND ij."operation"='INVOICE_EXPORT' AND ij."sourceKey"=i."id"::text
      LEFT JOIN "CommercialAccountingSyncJob" cj ON cj."connectionId"=${c}::uuid AND cj."operation"='CUSTOMER_EXPORT' AND cj."sourceKey"=a."id"::text
      WHERE ((i."issuedAt" IS NOT NULL AND (cm."connectionId" IS NOT NULL OR cj."id" IS NOT NULL)) OR im."connectionId" IS NOT NULL OR ij."id" IS NOT NULL
        OR EXISTS (SELECT 1 FROM "CommercialInvoiceCredit" cr JOIN "CommercialAccountingCreditMap" m
          ON m."creditId"=cr."id" AND m."connectionId"=${c}::uuid WHERE cr."invoiceId"=i."id"))
        ${filter.customerAccountId ? Prisma.sql`AND i."customerAccountId"=${filter.customerAccountId}::uuid` : Prisma.empty}
        ${filter.currency ? Prisma.sql`AND i."currency"=${filter.currency}` : Prisma.empty}
        ${invoiceId ? Prisma.sql`AND i."id"=${invoiceId}::uuid` : Prisma.empty}
      ORDER BY i."invoiceNumber" DESC LIMIT ${reconciliationLimit + 1}
    )
    SELECT i."id",i."customerAccountId",i."customerCode",i."invoiceNumber"::text AS "invoiceNumber",
      i."status",i."currency",i."baseAmountCents" AS "amountCents",i."customerMapped",i."invoiceMapped",
      i."customerEvidence",i."invoiceEvidence",i."invoiceJob",i."customerJob",
      p.data AS payments, cr.data AS credits,
      (SELECT jsonb_build_object('id',r."id",'sequence',r."sequence",'snapshotHash',r."snapshotHash",
        'disposition',r."disposition",'followUpAt',r."followUpAt",'recordedAt',r."recordedAt")
        FROM "CommercialAccountingReconciliationReview" r WHERE r."connectionId"=${c}::uuid AND r."invoiceId"=i."id"
        ORDER BY r."sequence" DESC LIMIT 1) AS "latestReview"
    FROM candidates i
    CROSS JOIN LATERAL (
      SELECT jsonb_build_object(
        'net',COALESCE(sum(p."amountCents") FILTER (WHERE r."id" IS NULL),0)::text,
        'mappedNet',COALESCE(sum(p."amountCents") FILTER (WHERE r."id" IS NULL AND m."paymentId" IS NOT NULL),0)::text,
        'unmappedCount',count(*) FILTER (WHERE r."id" IS NULL AND m."paymentId" IS NULL),
        'reversedMappedCount',count(*) FILTER (WHERE r."id" IS NOT NULL AND m."paymentId" IS NOT NULL),
        'evidence',COALESCE(jsonb_agg(jsonb_build_array(p."id",p."amountCents",r."id",to_jsonb(m)) ORDER BY p."id"),'[]'::jsonb)) AS data
      FROM "CommercialPayment" p LEFT JOIN "CommercialPaymentReversal" r ON r."paymentId"=p."id"
      LEFT JOIN "CommercialAccountingPaymentMap" m ON m."connectionId"=${c}::uuid AND m."paymentId"=p."id"
      WHERE p."invoiceId"=i."id"
    ) p
    CROSS JOIN LATERAL (
      SELECT jsonb_build_object(
        'net',COALESCE(sum(cr."amountCents") FILTER (WHERE r."id" IS NULL),0)::text,
        'mappedNet',COALESCE(sum(cr."amountCents") FILTER (WHERE r."id" IS NULL AND m."creditId" IS NOT NULL),0)::text,
        'unmappedCount',count(*) FILTER (WHERE r."id" IS NULL AND m."creditId" IS NULL),
        'reversedMappedCount',count(*) FILTER (WHERE r."id" IS NOT NULL AND m."creditId" IS NOT NULL),
        'evidence',COALESCE(jsonb_agg(jsonb_build_array(cr."id",cr."amountCents",r."id",to_jsonb(m)) ORDER BY cr."id"),'[]'::jsonb)) AS data
      FROM "CommercialInvoiceCredit" cr LEFT JOIN "CommercialCreditReversal" r ON r."creditId"=cr."id"
      LEFT JOIN "CommercialAccountingCreditMap" m ON m."connectionId"=${c}::uuid AND m."creditId"=cr."id"
      WHERE cr."invoiceId"=i."id"
    ) cr
    ORDER BY i."invoiceNumber" DESC`);
  if (rows.length > reconciliationLimit) throw new SubscriptionValidationError("More than 10,000 candidate invoices; narrow by customer or currency.");
  const [{ asOf }] = await tx.$queryRaw<{ asOf: Date }[]>`SELECT CURRENT_TIMESTAMP AS "asOf"`;
  return { asOf, rows: rows.map(row => describeReconciliation(row, c, asOf)) };
}

export function reconciliationTotals(rows: ReconciliationRow[]) {
  const sums = new Map<string, { invoices: number; invoiceCents: bigint; balanceCents: bigint; payments: bigint; mappedPayments: bigint; credits: bigint; mappedCredits: bigint }>();
  for (const row of rows) {
    const value = sums.get(row.currency) ?? { invoices: 0, invoiceCents: 0n, balanceCents: 0n, payments: 0n, mappedPayments: 0n, credits: 0n, mappedCredits: 0n };
    value.invoices++;
    value.invoiceCents += row.status === "ISSUED" ? BigInt(row.amountCents) : 0n;
    value.balanceCents += BigInt(row.balanceCents);
    value.payments += BigInt(row.paymentCents); value.mappedPayments += BigInt(row.mappedPaymentCents);
    value.credits += BigInt(row.creditCents); value.mappedCredits += BigInt(row.mappedCreditCents);
    sums.set(row.currency, value);
  }
  return [...sums.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([currency, v]) => ({
    currency, invoices: v.invoices, invoiceCents: v.invoiceCents.toString(), balanceCents: v.balanceCents.toString(),
    paymentCents: v.payments.toString(), mappedPaymentCents: v.mappedPayments.toString(),
    creditCents: v.credits.toString(), mappedCreditCents: v.mappedCredits.toString(),
  }));
}

export async function readLocalReconciliation(tx: Prisma.TransactionClient, context: PlatformAuthorizationContext, filter: Filter) {
  requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
  await requireScope(tx, filter.connectionId, filter.customerAccountId);
  const { rows, asOf } = await snapshot(tx, filter);
  const filtered = rows.filter(row => filter.view === "all" || (filter.view === "attention" ? row.flags.length > 0 : ["FOLLOW_UP", "OVERDUE", "STALE"].includes(row.reviewState)));
  return { asOf: asOf.toISOString(), connectionId: filter.connectionId, view: filter.view,
    providerVerified: false as const, candidateCount: rows.length, attentionCount: rows.filter(r => r.flags.length > 0).length,
    total: filtered.length, page: filter.page, pageSize, totals: reconciliationTotals(filtered),
    rows: filter.format ? filtered : filtered.slice((filter.page - 1) * pageSize, filter.page * pageSize) };
}
export type ReconciliationReport = Awaited<ReturnType<typeof readLocalReconciliation>>;

export function reconciliationCsv(report: ReconciliationReport) {
  return [
    ["Observed UTC", "Sandbox connection", "Customer ID", "Customer code", "Invoice ID", "Invoice number", "Invoice status", "Currency",
      "Invoice snapshot cents", "Local balance cents", "Net local payment cents", "Mapped net payment cents", "Unmapped net payment cents",
      "Net local credit cents", "Mapped net credit cents", "Unmapped net credit cents", "Customer mapped", "Invoice mapped",
      "Unmapped payment count", "Unmapped credit count", "Reversed mapped payment count", "Reversed mapped credit count",
      "Customer export status", "Invoice export status", "Local review state", "Follow-up UTC", "Flags"],
    ...report.rows.map(row => [report.asOf, report.connectionId, row.customerAccountId, row.customerCode, row.id, row.invoiceNumber,
      row.status, row.currency, row.amountCents, row.balanceCents, row.paymentCents, row.mappedPaymentCents, row.unmappedPaymentCents,
      row.creditCents, row.mappedCreditCents, row.unmappedCreditCents, row.customerMapped, row.invoiceMapped,
      row.unmappedPayments, row.unmappedCredits, row.reversedMappedPayments, row.reversedMappedCredits, row.customerJobStatus,
      row.invoiceJobStatus, row.reviewState, row.latestReview?.followUpAt, row.flags.join(";")]),
  ];
}

async function exactRow(tx: Prisma.TransactionClient, connectionId: string, invoiceId: string) {
  await requireScope(tx, connectionId);
  const { rows, asOf } = await snapshot(tx, { connectionId, view: "all", page: 1 }, invoiceId);
  if (!rows[0]) throw new LocalReconciliationNotFound("Accounting scope unavailable");
  return { row: rows[0], asOf };
}

export async function readReconciliationHistory(tx: Prisma.TransactionClient, context: PlatformAuthorizationContext, connectionId: string, invoiceId: string, before?: number) {
  requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
  const { row } = await exactRow(tx, connectionId, invoiceId);
  const history = await tx.$queryRaw<StoredReview[]>(Prisma.sql`
    SELECT "id","sequence","snapshotHash","disposition","followUpAt","reason","actorIdentityId","actorMembershipId","recordedAt","connectionId","invoiceId"
    FROM "CommercialAccountingReconciliationReview" WHERE "connectionId"=${connectionId}::uuid AND "invoiceId"=${invoiceId}::uuid
    ${before ? Prisma.sql`AND "sequence"<${before}` : Prisma.empty} ORDER BY "sequence" DESC LIMIT 51`);
  return { row, rows: history.slice(0, 50), nextBefore: history.length > 50 ? history[49].sequence : null };
}

export async function recordReconciliationReview(tx: Prisma.TransactionClient, context: PlatformAuthorizationContext, input: ReviewInput) {
  requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
  requirePlatformAuthorization(context, { permission: "platform.subscription.manage" });
  // Serialize review sequence and ledger changes on the invoice. The API uses SERIALIZABLE for mapping/job changes.
  await tx.$queryRaw`SELECT "id" FROM "CommercialInvoice" WHERE "id"=${input.invoiceId}::uuid FOR UPDATE`;
  const { row, asOf } = await exactRow(tx, input.connectionId, input.invoiceId);
  const previous = await tx.$queryRaw<StoredReview[]>`SELECT * FROM "CommercialAccountingReconciliationReview" WHERE "submissionKey"=${input.submissionKey}::uuid`;
  if (previous[0]) {
    const p = previous[0];
    if (p.connectionId !== input.connectionId || p.invoiceId !== input.invoiceId || p.actorIdentityId !== context.platformIdentityId ||
        p.actorMembershipId !== context.platformMembershipId || p.sequence !== input.expectedSequence + 1 || p.snapshotHash !== input.snapshotHash ||
        p.disposition !== input.disposition || p.reason !== input.reason || (p.followUpAt?.toISOString() ?? null) !== (input.followUpAt ? new Date(input.followUpAt).toISOString() : null)) {
      throw new SubscriptionConflictError("Review submission key already used");
    }
    return { id: p.id, sequence: p.sequence };
  }
  if (row.snapshotHash !== input.snapshotHash || (row.latestReview?.sequence ?? 0) !== input.expectedSequence)
    throw new SubscriptionConflictError("Local accounting evidence or review changed; refresh before recording");
  if (input.followUpAt && new Date(input.followUpAt) <= asOf) throw new SubscriptionValidationError("Follow-up must be in the future");
  const saved = await tx.$queryRaw<{ id: string; sequence: number }[]>`
    INSERT INTO "CommercialAccountingReconciliationReview" ("connectionId","invoiceId","sequence","snapshotHash","submissionKey","disposition","followUpAt","reason","actorIdentityId","actorMembershipId")
    VALUES (${input.connectionId}::uuid,${input.invoiceId}::uuid,${input.expectedSequence + 1},${input.snapshotHash},${input.submissionKey}::uuid,
      ${input.disposition},${input.followUpAt ? new Date(input.followUpAt) : null}::timestamptz,${input.reason},
      ${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid)
    ON CONFLICT DO NOTHING RETURNING "id","sequence"`;
  if (!saved.length) throw new SubscriptionConflictError("Review already recorded; refresh before continuing");
  await writePlatformAudit(tx, context, "accounting.reconciliation.local_review.recorded", "CommercialAccountingReconciliationReview", saved[0].id,
    input.reason, { connectionId: input.connectionId, invoiceId: input.invoiceId, snapshotHash: input.snapshotHash,
      sequence: saved[0].sequence, disposition: input.disposition, followUpAt: input.followUpAt, flags: row.flags });
  return saved[0];
}
