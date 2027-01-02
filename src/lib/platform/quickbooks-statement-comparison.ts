import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { SubscriptionConflictError, SubscriptionValidationError, writePlatformAudit } from "./subscriptions";
import { LocalReconciliationNotFound } from "./quickbooks-local-reconciliation";

export const statementTemplate = "kind,external_reference,invoice_reference,currency,amount_cents";
const maxSourceRows = 2000;
const maxLocalRows = 4000;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const ref = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const kindInput = z.enum(["INVOICE", "PAYMENT", "CREDIT"]);
const coverageInput = z.enum(["PROVIDED_ROWS", "COMPLETE_MAPPED_CUSTOMER"]);
const scope = { connectionId: z.string().uuid(), customerAccountId: z.string().uuid() };
const comparisonFields = { ...scope, coverage: coverageInput, csv: z.string().min(1).max(512000), sandboxConfirmed: z.literal(true) };
const actionInput = z.enum(["OBSERVE", "FOLLOW_UP", "PROPOSE_PLAN", "APPROVE_PLAN", "RETURN_PLAN", "WITHDRAW_PLAN"]);
export const statementMutation = z.discriminatedUnion("action", [
  z.object({ action: z.literal("PREVIEW"), ...comparisonFields }).strict(),
  z.object({ action: z.literal("RECORD"), ...comparisonFields, sourceLabel: z.string().trim().min(1).max(120),
    reason: z.string().trim().min(1).max(1000), expectedDigest: digest, submissionKey: z.string().uuid() }).strict(),
  z.object({ action: z.literal("REVIEW"), ...scope, comparisonId: z.string().uuid(), ordinal: z.number().int().min(1).max(6000),
    expectedSequence: z.number().int().min(0).max(2147483646), submissionKey: z.string().uuid(),
    decision: actionInput, reason: z.string().trim().min(1).max(1000), dueAt: z.iso.datetime().nullable() }).strict(),
]);
type Mutation = z.infer<typeof statementMutation>;
type CompareInput = Extract<Mutation, { action: "PREVIEW" | "RECORD" }>;
type RecordInput = Extract<Mutation, { action: "RECORD" }>;
type ReviewInput = Extract<Mutation, { action: "REVIEW" }>;
type Kind = z.infer<typeof kindInput>;
type Coverage = z.infer<typeof coverageInput>;
type ReviewAction = z.infer<typeof actionInput>;
export const statementReadInput = z.object({ ...scope, comparisonId: z.string().uuid().optional(),
  ordinal: z.coerce.number().int().min(1).max(6000).optional(),
  before: z.coerce.number().int().positive().max(2147483647).optional(),
  view: z.enum(["exceptions", "all", "follow-up"]).default("exceptions"),
  page: z.coerce.number().int().min(1).max(120).default(1), format: z.literal("csv").optional(),
}).strict();
type ReadInput = z.infer<typeof statementReadInput>;
type SourceRow = { line: number; kind: Kind; externalReference: string; invoiceReference: string | null; currency: string; amountCents: number };
export type LocalStatementRow = {
  kind: Kind; externalReference: string; invoiceReference: string | null; recordId: string; invoiceId: string;
  invoiceNumber: string; currency: string; amountCents: number; status: string; reversed: boolean;
};
export type StatementRow = {
  ordinal: number; sourceLine: number | null; kind: Kind; referenceDigest: string;
  sourceCurrency: string | null; sourceCents: number | null; localCurrency: string | null; localCents: number | null;
  localRecordId: string | null; invoiceId: string | null; invoiceNumber: string | null; localStatus: string | null; flags: string[];
};
type LatestReview = { id: string; sequence: number; action: ReviewAction; dueAt: Date | null; actorIdentityId: string; actorMembershipId: string; reason: string; recordedAt: Date };

function requireRead(context: PlatformAuthorizationContext) { requirePlatformAuthorization(context, { permission: "platform.subscription.read" }); }
function requireManage(context: PlatformAuthorizationContext) { requireRead(context); requirePlatformAuthorization(context, { permission: "platform.subscription.manage" }); }
const key = (row: { kind: Kind; externalReference: string; invoiceReference: string | null }) =>
  JSON.stringify([row.kind, row.externalReference, row.kind === "PAYMENT" ? row.invoiceReference : null]);

export function parseStatementCsv(csv: string, allowEmpty = false): SourceRow[] {
  const lines = csv.replace(/^\uFEFF/u, "").trimEnd().split(/\r?\n/u);
  const decode = (value: string) => {
    const trimmed = value.trim();
    return trimmed.startsWith('"') && trimmed.endsWith('"') ? trimmed.slice(1, -1) : trimmed;
  };
  // Normalized template: references and currency codes contain no commas, quotes or newlines.
  // Quoting plain fields is accepted; arbitrary QuickBooks CSV export formats are not.
  if (lines[0]?.split(",").map(decode).join(",") !== statementTemplate || (!allowEmpty && lines.length < 2) || lines.length > maxSourceRows + 1)
    throw new SubscriptionValidationError("Use the normalized statement CSV header and 1–2,000 data rows; header-only is allowed for complete coverage.");
  const seen = new Set<string>();
  return lines.slice(1).map((line, i) => {
    const cells = line.split(",").map(decode);
    const [rawKind, externalReference, invoiceReference, currency, cents] = cells;
    if (cells.length !== 5 || !kindInput.safeParse(rawKind).success || !ref.safeParse(externalReference).success ||
      (rawKind === "INVOICE" ? invoiceReference !== "" : !ref.safeParse(invoiceReference).success) ||
      !/^[A-Z]{3}$/u.test(currency) || !/^(0|[1-9][0-9]{0,9})$/u.test(cents) ||
      Number(cents) > 2147483647 || (rawKind !== "INVOICE" && Number(cents) === 0))
      throw new SubscriptionValidationError("Invalid normalized statement data on line " + (i + 2) + ".");
    const row: SourceRow = { line: i + 2, kind: rawKind as Kind, externalReference, invoiceReference: invoiceReference || null, currency, amountCents: Number(cents) };
    if (seen.has(key(row))) throw new SubscriptionValidationError("Duplicate transaction or payment allocation on line " + row.line + ".");
    seen.add(key(row));
    return row;
  });
}

export function compareStatementRows(source: SourceRow[], local: LocalStatementRow[], coverage: Coverage, connectionId: string, customerAccountId: string) {
  const byKey = new Map(local.map(row => [key(row), row]));
  const seen = new Set<string>();
  const rows: StatementRow[] = [];
  function append(provided: SourceRow | null, mapped: LocalStatementRow | null, flags: string[]) {
    const identity = provided ?? mapped!;
    rows.push({ ordinal: rows.length + 1, sourceLine: provided?.line ?? null, kind: identity.kind,
      referenceDigest: hash([connectionId, customerAccountId, key(identity), identity.invoiceReference]),
      sourceCurrency: provided?.currency ?? null, sourceCents: provided?.amountCents ?? null,
      localCurrency: mapped?.currency ?? null, localCents: mapped?.amountCents ?? null,
      localRecordId: mapped?.recordId ?? null, invoiceId: mapped?.invoiceId ?? null,
      invoiceNumber: mapped?.invoiceNumber ?? null, localStatus: mapped ? (mapped.reversed ? "REVERSED" : mapped.status) : null, flags });
  }
  for (const provided of source) {
    const k = key(provided), mapped = byKey.get(k) ?? null;
    seen.add(k);
    const flags: string[] = [];
    if (!mapped) flags.push(provided.kind === "PAYMENT" ? "PAYMENT_ALLOCATION_NOT_MAPPED_IN_SCOPE" : "REFERENCE_NOT_MAPPED_IN_SCOPE");
    else {
      if (provided.currency !== mapped.currency) flags.push("CURRENCY_MISMATCH");
      if (provided.amountCents !== mapped.amountCents) flags.push("AMOUNT_MISMATCH");
      if (provided.kind !== "INVOICE" && provided.invoiceReference !== mapped.invoiceReference) flags.push("INVOICE_LINK_MISMATCH");
      if (mapped.status !== "ISSUED") flags.push("LOCAL_INVOICE_NOT_ISSUED");
      if (mapped.reversed) flags.push("LOCAL_ENTRY_REVERSED");
    }
    append(provided, mapped, flags);
  }
  // Only an explicitly attested complete, current mapped-customer inventory permits absence flags.
  if (coverage === "COMPLETE_MAPPED_CUSTOMER") {
    for (const mapped of local) if (mapped.status === "ISSUED" && !mapped.reversed && !seen.has(key(mapped)))
      append(null, mapped, ["ACTIVE_MAPPED_RECORD_ABSENT_FROM_PROVIDED_SNAPSHOT"]);
  }
  return rows;
}

export function statementTotals(rows: StatementRow[]) {
  const totals = new Map<string, { currency: string; kind: Kind; sourceCents: bigint; localMappedCents: bigint; sourceCount: number; localCount: number }>();
  function value(currency: string, kind: Kind) {
    const id = currency + ":" + kind;
    if (!totals.has(id)) totals.set(id, { currency, kind, sourceCents: 0n, localMappedCents: 0n, sourceCount: 0, localCount: 0 });
    return totals.get(id)!;
  }
  for (const row of rows) {
    if (row.sourceCurrency && row.sourceCents !== null) { const v = value(row.sourceCurrency, row.kind); v.sourceCents += BigInt(row.sourceCents); v.sourceCount++; }
    // Show comparable active local values, not reversed or non-issued snapshots.
    if (row.localCurrency && row.localCents !== null && row.localStatus === "ISSUED") {
      const v = value(row.localCurrency, row.kind); v.localMappedCents += BigInt(row.localCents); v.localCount++;
    }
  }
  return [...totals.values()].sort((a,b) => (a.currency + a.kind).localeCompare(b.currency + b.kind)).map(v => ({
    ...v, sourceCents: v.sourceCents.toString(), localMappedCents: v.localMappedCents.toString(),
  }));
}

async function requireSandbox(tx: Prisma.TransactionClient, connectionId: string, customerAccountId: string, mapped: boolean) {
  const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT a."id" FROM "CommercialAccountingConnection" a
    JOIN "CustomerAccount" c ON c."id"=${customerAccountId}::uuid
    WHERE a."id"=${connectionId}::uuid AND a."provider"='QUICKBOOKS_ONLINE' AND a."environment"='SANDBOX'
      ${mapped ? Prisma.sql`AND EXISTS (SELECT 1 FROM "CommercialAccountingCustomerMap" m WHERE m."connectionId"=a."id" AND m."customerAccountId"=c."id")` : Prisma.empty}`);
  if (!rows.length) throw new LocalReconciliationNotFound("Selected sandbox accounting customer unavailable");
}

async function readLocalMappings(tx: Prisma.TransactionClient, c: string, customerId: string) {
  const local = await tx.$queryRaw<LocalStatementRow[]>`
    WITH mapped AS (
      SELECT 'INVOICE' AS kind,m."externalInvoiceId" AS "externalReference",NULL::text AS "invoiceReference",
        i."id" AS "recordId",i."id" AS "invoiceId",i."invoiceNumber"::text AS "invoiceNumber",i."currency",i."baseAmountCents" AS "amountCents",i."status",false AS reversed
      FROM "CommercialAccountingInvoiceMap" m JOIN "CommercialInvoice" i ON i."id"=m."invoiceId"
      WHERE m."connectionId"=${c}::uuid AND i."customerAccountId"=${customerId}::uuid
      UNION ALL
      SELECT 'PAYMENT',m."externalPaymentId",m."externalInvoiceId",p."id",i."id",i."invoiceNumber"::text,i."currency",p."amountCents",i."status",r."id" IS NOT NULL
      FROM "CommercialAccountingPaymentMap" m JOIN "CommercialPayment" p ON p."id"=m."paymentId"
      JOIN "CommercialInvoice" i ON i."id"=p."invoiceId" LEFT JOIN "CommercialPaymentReversal" r ON r."paymentId"=p."id"
      WHERE m."connectionId"=${c}::uuid AND i."customerAccountId"=${customerId}::uuid
      UNION ALL
      SELECT 'CREDIT',m."externalCreditMemoId",im."externalInvoiceId",cr."id",i."id",i."invoiceNumber"::text,i."currency",cr."amountCents",i."status",r."id" IS NOT NULL
      FROM "CommercialAccountingCreditMap" m JOIN "CommercialInvoiceCredit" cr ON cr."id"=m."creditId"
      JOIN "CommercialInvoice" i ON i."id"=cr."invoiceId" LEFT JOIN "CommercialCreditReversal" r ON r."creditId"=cr."id"
      LEFT JOIN "CommercialAccountingInvoiceMap" im ON im."connectionId"=m."connectionId" AND im."invoiceId"=i."id"
      WHERE m."connectionId"=${c}::uuid AND i."customerAccountId"=${customerId}::uuid
    )
    SELECT * FROM mapped ORDER BY kind,"externalReference","invoiceReference","recordId" LIMIT ${maxLocalRows + 1}`;
  if (local.length > maxLocalRows) throw new SubscriptionValidationError("More than 4,000 local mapped records; this customer requires a separate bounded reconciliation workflow.");
  return local;
}

// Separate local evidence digest allows later closeout readiness to compare current mappings
// without retaining the source file or reconstructing its external references.
export async function readStatementMappingEvidence(tx: Prisma.TransactionClient, connectionId: string, customerAccountId: string) {
  const customer = await tx.$queryRaw<{ externalCustomerId: string; createdAt: Date }[]>`
    SELECT "externalCustomerId","createdAt" FROM "CommercialAccountingCustomerMap"
    WHERE "connectionId"=${connectionId}::uuid AND "customerAccountId"=${customerAccountId}::uuid`;
  const local = await readLocalMappings(tx, connectionId, customerAccountId);
  return { local, customerMapped: customer.length === 1, mappingDigest: hash([connectionId, customerAccountId, customer, local]) };
}

export async function previewStatement(tx: Prisma.TransactionClient, context: PlatformAuthorizationContext, input: CompareInput) {
  requireManage(context);
  const source = parseStatementCsv(input.csv, input.coverage === "COMPLETE_MAPPED_CUSTOMER");
  await requireSandbox(tx, input.connectionId, input.customerAccountId, true);
  const { local, mappingDigest } = await readStatementMappingEvidence(tx, input.connectionId, input.customerAccountId);
  const sourceDigest = hash(source);
  const rows = compareStatementRows(source, local, input.coverage, input.connectionId, input.customerAccountId);
  const comparisonDigest = hash([input.connectionId, input.customerAccountId, input.coverage, sourceDigest, mappingDigest, rows]);
  const [{ asOf }] = await tx.$queryRaw<{ asOf: Date }[]>`SELECT CURRENT_TIMESTAMP AS "asOf"`;
  return { connectionId: input.connectionId, customerAccountId: input.customerAccountId, coverage: input.coverage,
    sourceDigest, comparisonDigest, mappingDigest, sourceCount: source.length, rowCount: rows.length, exceptionCount: rows.filter(r => r.flags.length).length,
    providerVerified: false as const, asOf: asOf.toISOString(), rows, totals: statementTotals(rows) };
}
export type StatementPreview = Awaited<ReturnType<typeof previewStatement>>;

type ComparisonHeader = { id: string; connectionId: string; customerAccountId: string; sourceLabel: string; reason: string; coverage: Coverage;
  sourceDigest: string; comparisonDigest: string; sourceCount: number; rowCount: number; exceptionCount: number;
  actorIdentityId: string; actorMembershipId: string; recordedAt: Date };
type StoredComparison = ComparisonHeader & { result: { rows: StatementRow[]; totals: ReturnType<typeof statementTotals>; mappingDigest?: string } };
export async function recordStatement(tx: Prisma.TransactionClient, context: PlatformAuthorizationContext, input: RecordInput) {
  requireManage(context);
  const sourceDigest = hash(parseStatementCsv(input.csv, input.coverage === "COMPLETE_MAPPED_CUSTOMER"));
  await requireSandbox(tx, input.connectionId, input.customerAccountId, false);
  const previous = await tx.$queryRaw<ComparisonHeader[]>`
    SELECT "id","connectionId","customerAccountId","sourceLabel","reason","coverage","sourceDigest","comparisonDigest","actorIdentityId","actorMembershipId"
    FROM "CommercialAccountingStatementComparison" WHERE "submissionKey"=${input.submissionKey}::uuid`;
  if (previous[0]) {
    const p = previous[0];
    if (p.connectionId !== input.connectionId || p.customerAccountId !== input.customerAccountId ||
      p.actorIdentityId !== context.platformIdentityId || p.actorMembershipId !== context.platformMembershipId ||
      p.sourceLabel !== input.sourceLabel || p.reason !== input.reason || p.coverage !== input.coverage ||
      p.sourceDigest !== sourceDigest || p.comparisonDigest !== input.expectedDigest) throw new SubscriptionConflictError("Statement submission key already used");
    return { id: p.id };
  }
  const preview = await previewStatement(tx, context, input);
  if (preview.comparisonDigest !== input.expectedDigest) throw new SubscriptionConflictError("Local mapping evidence changed; preview again");
  const saved = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO "CommercialAccountingStatementComparison" ("connectionId","customerAccountId","submissionKey","sourceLabel","reason","coverage","sourceDigest","comparisonDigest",
      "sourceCount","rowCount","exceptionCount","result","actorIdentityId","actorMembershipId")
    VALUES (${input.connectionId}::uuid,${input.customerAccountId}::uuid,${input.submissionKey}::uuid,${input.sourceLabel},${input.reason},${input.coverage},
      ${preview.sourceDigest},${preview.comparisonDigest},${preview.sourceCount},${preview.rowCount},${preview.exceptionCount},
      ${JSON.stringify({ rows: preview.rows, totals: preview.totals, mappingDigest: preview.mappingDigest })}::jsonb,${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid)
    ON CONFLICT DO NOTHING RETURNING "id"`;
  if (!saved.length) throw new SubscriptionConflictError("Statement submission changed; refresh register");
  await writePlatformAudit(tx, context, "accounting.statement.comparison.recorded", "CommercialAccountingStatementComparison", saved[0].id, input.reason,
    { connectionId: input.connectionId, customerAccountId: input.customerAccountId, sourceDigest, comparisonDigest: preview.comparisonDigest, coverage: input.coverage,
      sourceCount: preview.sourceCount, exceptionCount: preview.exceptionCount, providerVerified: false });
  return saved[0];
}

async function storedStatement(tx: Prisma.TransactionClient, input: { connectionId: string; customerAccountId: string; comparisonId: string }, lock = false) {
  const rows = await tx.$queryRaw<StoredComparison[]>(Prisma.sql`SELECT "id","connectionId","customerAccountId","sourceLabel","reason","coverage","sourceDigest","comparisonDigest",
    "sourceCount","rowCount","exceptionCount","result","actorIdentityId","actorMembershipId","recordedAt" FROM "CommercialAccountingStatementComparison"
    WHERE "id"=${input.comparisonId}::uuid AND "connectionId"=${input.connectionId}::uuid AND "customerAccountId"=${input.customerAccountId}::uuid
    ${lock ? Prisma.sql`FOR UPDATE` : Prisma.empty}`);
  if (!rows.length) throw new LocalReconciliationNotFound("Statement comparison unavailable");
  return rows[0];
}

export function statementReviewState(latest: LatestReview | null, asOf: Date) {
  if (!latest) return { state: "OPEN", overdue: false };
  return { state: ({ OBSERVE: "OBSERVED", FOLLOW_UP: "FOLLOW_UP", PROPOSE_PLAN: "PLAN_PROPOSED", APPROVE_PLAN: "PLAN_APPROVED",
    RETURN_PLAN: "PLAN_RETURNED", WITHDRAW_PLAN: "PLAN_WITHDRAWN" })[latest.action],
    overdue: latest.dueAt !== null && new Date(latest.dueAt).getTime() <= asOf.getTime() };
}
export function validateStatementDecision(prior: LatestReview | null, input: Pick<ReviewInput, "expectedSequence" | "decision" | "dueAt">, actorId: string, asOf: Date) {
  if ((prior?.sequence ?? 0) !== input.expectedSequence) throw new SubscriptionConflictError("Review changed; refresh the exception");
  if (prior?.action === "PROPOSE_PLAN") {
    if (input.decision === "APPROVE_PLAN" || input.decision === "RETURN_PLAN") {
      if (prior.actorIdentityId === actorId) throw new SubscriptionConflictError("A different reviewer must decide the correction plan");
    } else if (input.decision === "WITHDRAW_PLAN") {
      if (prior.actorIdentityId !== actorId) throw new SubscriptionConflictError("Only the proposer may withdraw the correction plan");
    } else throw new SubscriptionConflictError("Decide or withdraw the pending plan first");
  } else if (!["OBSERVE", "FOLLOW_UP", "PROPOSE_PLAN"].includes(input.decision)) {
    throw new SubscriptionConflictError("A pending correction plan is required");
  }
  const needsDue = ["FOLLOW_UP", "PROPOSE_PLAN", "APPROVE_PLAN"].includes(input.decision);
  if (needsDue !== (input.dueAt !== null) || (input.dueAt && new Date(input.dueAt) <= asOf))
    throw new SubscriptionValidationError("Provide a future deadline only for follow-up, proposal or plan approval");
}

async function latestReviews(tx: Prisma.TransactionClient, id: string) {
  return tx.$queryRaw<(LatestReview & { rowOrdinal: number })[]>`
    SELECT DISTINCT ON ("rowOrdinal") "rowOrdinal","id","sequence","action","dueAt","actorIdentityId","actorMembershipId","reason","recordedAt"
    FROM "CommercialAccountingStatementReview" WHERE "comparisonId"=${id}::uuid ORDER BY "rowOrdinal","sequence" DESC`;
}
export async function recordStatementReview(tx: Prisma.TransactionClient, context: PlatformAuthorizationContext, input: ReviewInput) {
  requireManage(context);
  await requireSandbox(tx, input.connectionId, input.customerAccountId, false);
  const statement = await storedStatement(tx, input, true);
  const row = statement.result.rows[input.ordinal - 1];
  if (!row || !row.flags.length) throw new LocalReconciliationNotFound("Statement exception unavailable");
  const existing = await tx.$queryRaw<(LatestReview & { comparisonId: string; rowOrdinal: number })[]>`
    SELECT * FROM "CommercialAccountingStatementReview" WHERE "submissionKey"=${input.submissionKey}::uuid`;
  if (existing[0]) {
    const p = existing[0];
    if (p.comparisonId !== input.comparisonId || p.rowOrdinal !== input.ordinal || p.sequence !== input.expectedSequence + 1 ||
      p.actorIdentityId !== context.platformIdentityId || p.actorMembershipId !== context.platformMembershipId || p.action !== input.decision || p.reason !== input.reason ||
      (p.dueAt?.toISOString() ?? null) !== (input.dueAt ? new Date(input.dueAt).toISOString() : null))
      throw new SubscriptionConflictError("Review submission key already used");
    return { id: p.id };
  }
  const prior = await tx.$queryRaw<LatestReview[]>`
    SELECT * FROM "CommercialAccountingStatementReview" WHERE "comparisonId"=${input.comparisonId}::uuid AND "rowOrdinal"=${input.ordinal}
    ORDER BY "sequence" DESC LIMIT 1`;
  const [{ asOf }] = await tx.$queryRaw<{ asOf: Date }[]>`SELECT CURRENT_TIMESTAMP AS "asOf"`;
  validateStatementDecision(prior[0] ?? null, input, context.platformIdentityId, asOf);
  const saved = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO "CommercialAccountingStatementReview" ("comparisonId","rowOrdinal","sequence","submissionKey","action","reason","dueAt","actorIdentityId","actorMembershipId")
    VALUES (${input.comparisonId}::uuid,${input.ordinal},${input.expectedSequence + 1},${input.submissionKey}::uuid,${input.decision},${input.reason},
      ${input.dueAt ? new Date(input.dueAt) : null}::timestamptz,${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid)
    ON CONFLICT DO NOTHING RETURNING "id"`;
  if (!saved.length) throw new SubscriptionConflictError("Statement review changed; refresh");
  await writePlatformAudit(tx, context, "accounting.statement.review.recorded", "CommercialAccountingStatementReview", saved[0].id, input.reason,
    { connectionId: input.connectionId, customerAccountId: input.customerAccountId, comparisonId: input.comparisonId, rowOrdinal: input.ordinal,
      sequence: input.expectedSequence + 1, decision: input.decision, dueAt: input.dueAt, comparisonDigest: statement.comparisonDigest, executionAuthorized: false });
  return saved[0];
}

export async function listStatementComparisons(tx: Prisma.TransactionClient, context: PlatformAuthorizationContext, input: ReadInput) {
  requireRead(context);
  await requireSandbox(tx, input.connectionId, input.customerAccountId, false);
  const rows = await tx.$queryRaw<ComparisonHeader[]>`SELECT "id","connectionId","customerAccountId","sourceLabel","coverage","sourceDigest","comparisonDigest",
    "sourceCount","rowCount","exceptionCount","actorIdentityId","actorMembershipId","recordedAt"
    FROM "CommercialAccountingStatementComparison" WHERE "connectionId"=${input.connectionId}::uuid AND "customerAccountId"=${input.customerAccountId}::uuid
    ORDER BY "recordedAt" DESC,"id" LIMIT 51 OFFSET ${(input.page-1)*50}`;
  return { rows: rows.slice(0,50), page: input.page, hasMore: rows.length>50 };
}
export type StatementRegister = Awaited<ReturnType<typeof listStatementComparisons>>;

export async function readStatementComparison(tx: Prisma.TransactionClient, context: PlatformAuthorizationContext, input: ReadInput & { comparisonId: string }) {
  requireRead(context);
  await requireSandbox(tx, input.connectionId, input.customerAccountId, false);
  const { result, ...header } = await storedStatement(tx, input);
  const [{ asOf }] = await tx.$queryRaw<{ asOf: Date }[]>`SELECT CURRENT_TIMESTAMP AS "asOf"`;
  const latest = new Map((await latestReviews(tx, header.id)).map(r => [r.rowOrdinal, r]));
  const rows = result.rows.map(row => {
    const review = latest.get(row.ordinal) ?? null;
    return { ...row, latest: review ? { id: review.id, sequence: review.sequence, action: review.action, dueAt: review.dueAt, actorIdentityId: review.actorIdentityId, recordedAt: review.recordedAt } : null,
      ...statementReviewState(review, asOf) };
  });
  const filtered = rows.filter(r => input.view === "all" || (r.flags.length > 0 && (input.view === "exceptions" || r.latest?.dueAt)));
  return { header, totals: result.totals, mappingDigest: result.mappingDigest ?? null, asOf: asOf.toISOString(), providerVerified: false as const, total: filtered.length, page: input.page, pageSize: 50,
    overdue: rows.filter(r => r.flags.length && r.overdue).length, pendingPlans: rows.filter(r => r.state === "PLAN_PROPOSED").length,
    rows: input.format ? filtered : filtered.slice((input.page - 1)*50, input.page*50) };
}
export type StatementDetail = Awaited<ReturnType<typeof readStatementComparison>>;

export async function readStatementReviewHistory(tx: Prisma.TransactionClient, context: PlatformAuthorizationContext, input: ReadInput & { comparisonId: string; ordinal: number }) {
  requireRead(context);
  await requireSandbox(tx, input.connectionId, input.customerAccountId, false);
  const comparison = await storedStatement(tx, input);
  const row = comparison.result.rows[input.ordinal-1];
  if (!row || !row.flags.length) throw new LocalReconciliationNotFound("Statement exception unavailable");
  const history = await tx.$queryRaw<LatestReview[]>(Prisma.sql`
    SELECT "id","sequence","action","dueAt","actorIdentityId","actorMembershipId","reason","recordedAt" FROM "CommercialAccountingStatementReview"
    WHERE "comparisonId"=${input.comparisonId}::uuid AND "rowOrdinal"=${input.ordinal} ${input.before ? Prisma.sql`AND "sequence"<${input.before}` : Prisma.empty}
    ORDER BY "sequence" DESC LIMIT 51`);
  const current = input.before ? (await latestReviews(tx, input.comparisonId)).find(r => r.rowOrdinal===input.ordinal) ?? null : history[0] ?? null;
  return { row, current, rows: history.slice(0,50), nextBefore: history.length > 50 ? history[49].sequence : null, actorIdentityId: context.platformIdentityId };
}
export type StatementReviewHistory = Awaited<ReturnType<typeof readStatementReviewHistory>>;

export function statementComparisonCsv(detail: StatementDetail) {
  const h = detail.header;
  return [
    ["Comparison ID","Recorded UTC","Sandbox connection","Customer account","Coverage","Source SHA-256","Comparison SHA-256","Row","Source line",
      "Kind","Reference digest","Provided currency","Provided cents","Local currency","Local cents","Local record ID","Local invoice ID","Local invoice number",
      "Local status","Flags","Review state","Overdue","Follow-up UTC"],
    ...detail.rows.map(r => [h.id,h.recordedAt,h.connectionId,h.customerAccountId,h.coverage,h.sourceDigest,h.comparisonDigest,r.ordinal,r.sourceLine,
      r.kind,r.referenceDigest,r.sourceCurrency,r.sourceCents,r.localCurrency,r.localCents,r.localRecordId,r.invoiceId,r.invoiceNumber,r.localStatus,
      r.flags.join(";"),r.flags.length ? r.state : "NO_EXCEPTION",r.overdue,r.latest?.dueAt]),
  ];
}
