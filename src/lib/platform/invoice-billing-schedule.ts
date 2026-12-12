import { Prisma } from "@prisma/client";
import { amendmentPeriodPrice, type AmendmentPrice } from "../billing/amendment-pricing";
import { billingSchedule } from "./billing-schedule";

type InvoiceTerms = {
  id: string;
  customerAccountId: string;
  startsAt: Date;
  endsAt: Date | null;
  cadence: string | null;
  currency: string | null;
  baseAmountCents: number | null;
  canDraft: boolean;
};

type BillingPeriod = ReturnType<typeof billingSchedule>["periods"][number];
type ScheduleInvoice = {
  id: string;
  invoiceNumber: string;
  status: string;
  periodStartsAt: Date;
  periodEndsAt: Date;
  currency: string;
  baseAmountCents: number;
};

export type InvoiceBillingSchedule = {
  canDraft: boolean;
  reason: string | null;
  periods: Array<BillingPeriod & {
    blockReason: string | null;
    invoices: Omit<ScheduleInvoice, "periodStartsAt" | "periodEndsAt">[];
  }>;
};

export async function readInvoiceTerms(tx: Prisma.TransactionClient, subscriptionId: string, forDraft = false) {
  const [terms] = await tx.$queryRaw<InvoiceTerms[]>(Prisma.sql`
    SELECT s."id", s."customerAccountId", s."startsAt", s."endsAt",
      COALESCE(s."contractBillingCadence", pv."billingCadence")::text AS "cadence",
      COALESCE(s."contractCurrency", pv."currency") AS "currency",
      COALESCE(s."contractBaseAmountCents", pv."baseAmountCents") AS "baseAmountCents",
      (s."status" = 'ACTIVE' AND ca."status" = 'ACTIVE' AND ca."organizationId" IS NOT NULL) AS "canDraft"
    FROM "Subscription" s JOIN "PlanVersion" pv ON pv."id" = s."planVersionId"
    JOIN "CustomerAccount" ca ON ca."id" = s."customerAccountId"
    WHERE s."id" = ${subscriptionId}::uuid
    ${forDraft ? Prisma.sql`FOR UPDATE OF s, ca` : Prisma.empty}
  `);
  return terms;
}

export function scheduledInvoicePeriods(terms: InvoiceTerms) {
  return billingSchedule({ ...terms, startsAt: terms.startsAt.toISOString(), endsAt: terms.endsAt?.toISOString() ?? null });
}

export function readInvoicePricingAmendments(tx: Prisma.TransactionClient, subscriptionId: string) {
  return tx.$queryRaw<AmendmentPrice[]>`
    SELECT a."effectiveAt", a."currentRecurringCents", a."revisedRecurringCents", a."currency", a."cadence",
      (x."amendmentId" IS NOT NULL) AS activated
    FROM "SubscriptionSeatAmendment" a
    JOIN "SubscriptionSeatAmendmentDecision" d ON d."amendmentId" = a."id" AND d."decision" = 'APPROVED'
    LEFT JOIN "SubscriptionSeatAmendmentActivation" x ON x."amendmentId" = a."id"
    WHERE a."subscriptionId" = ${subscriptionId}::uuid
      AND NOT EXISTS (SELECT 1 FROM "SubscriptionSeatAmendmentCancellation" c WHERE c."amendmentId" = a."id")
    ORDER BY a."effectiveAt", a."id"
  `;
}

export function priceInvoicePeriod(period: BillingPeriod, cadence: string | null, amendments: readonly AmendmentPrice[]) {
  if (period.baseAmountCents === null) {
    return { baseAmountCents: null, blockReason: "Partial period requires approved billing terms" };
  }
  try {
    return {
      baseAmountCents: amendmentPeriodPrice({ ...period, baseAmountCents: period.baseAmountCents }, cadence, amendments),
      blockReason: null,
    };
  } catch (error) {
    return { baseAmountCents: null, blockReason: error instanceof Error ? error.message : "Amendment pricing requires review" };
  }
}

export async function readInvoiceBillingSchedule(tx: Prisma.TransactionClient, terms: InvoiceTerms): Promise<InvoiceBillingSchedule> {
  const schedule = scheduledInvoicePeriods(terms);
  const first = schedule.periods[0];
  const last = schedule.periods.at(-1);
  if (!first || !last) return { canDraft: terms.canDraft, reason: schedule.reason, periods: [] };
  const [amendments, invoices] = await Promise.all([
    readInvoicePricingAmendments(tx, terms.id),
    tx.$queryRaw<ScheduleInvoice[]>`
      SELECT "id", "invoiceNumber"::text, "status", "periodStartsAt", "periodEndsAt", "currency", "baseAmountCents"
      FROM "CommercialInvoice"
      WHERE "subscriptionId" = ${terms.id}::uuid
        AND "periodStartsAt" < ${last.endsAt}::timestamptz AND "periodEndsAt" > ${first.startsAt}::timestamptz
      ORDER BY "periodStartsAt", "invoiceNumber"
    `,
  ]);
  return {
    canDraft: terms.canDraft,
    reason: schedule.reason,
    periods: schedule.periods.map(period => ({
      ...period,
      ...priceInvoicePeriod(period, terms.cadence, amendments),
      invoices: invoices
        .filter(invoice => invoice.periodStartsAt.toISOString() < period.endsAt && invoice.periodEndsAt.toISOString() > period.startsAt)
        .map(({ id, invoiceNumber, status, currency, baseAmountCents }) => ({ id, invoiceNumber, status, currency, baseAmountCents })),
    })),
  };
}
