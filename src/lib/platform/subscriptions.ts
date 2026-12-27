import { createHash, randomUUID } from "node:crypto";
import { utcDateFilter } from "../billing/utc-date-filter";
import { clientAgingBuckets, invoiceDueWindowDays } from "../billing/client-aging-buckets";
import { countOccupiedSeats } from "../billing/occupied-seats";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "../db";
import {
  requirePlatformAuthorization,
  type PlatformAuthorizationContext,
} from "./authorization";
import { TRACE_QMS_OPTIONAL_MODULES, traceQmsDraftTerms, type TraceQmsDraftPricing } from "./trace-qms-pricing";
import { readCustomerModuleEntitlements } from "./customer-module-entitlements";
import type { InvoiceLedgerHistoryQuery } from "./invoice-ledger-history";
import { invoiceVoidBlockers, type InvoiceVoidDisposition } from "./invoice-void-disposition";
import { commercialCsv } from "./commercial-csv";
import { CustomerAccountNotFoundError } from "./customer-accounts";
import { formatReceivablesAmount, receivablesAgingColumns, type ReceivablesAgingRow, type ReceivablesInvoiceFilter } from "./receivables-aging";

export type CatalogRecordStatus = "DRAFT" | "ACTIVE" | "RETIRED";
export type SubscriptionStatus = "PENDING" | "ACTIVE" | "SUSPENDED" | "CANCELLED" | "EXPIRED";
export type BillingCadence = "MONTHLY" | "ANNUAL" | "CUSTOM";
export type EntitlementOverrideDecision = "ENABLE" | "DISABLE";

export interface ProductRecord {
  id: string;
  code: string;
  name: string;
  description: string | null;
  status: CatalogRecordStatus;
}

export interface FeatureRecord {
  id: string;
  productId: string;
  key: string;
  name: string;
  description: string | null;
  status: CatalogRecordStatus;
}

export interface PlanRecord {
  id: string;
  productId: string;
  code: string;
  name: string;
  description: string | null;
  status: CatalogRecordStatus;
}

export interface PlanVersionRecord {
  id: string;
  planId: string;
  version: number;
  status: CatalogRecordStatus;
  effectiveFrom: Date | null;
  effectiveTo: Date | null;
  activatedAt: Date | null;
  billingCadence: BillingCadence | null;
  currency: string | null;
  baseAmountCents: number | null;
  includedFullUsers: number | null;
  additionalUserRateCents: number | null;
  storageAllowanceGb: number | null;
  commercialMetadata: unknown;
  businessApprovedAt: Date | null;
  businessApprovedByIdentityId: string | null;
  businessApprovedByMembershipId: string | null;
  businessApprovalReason: string | null;
}

export interface SubscriptionRecord {
  id: string;
  customerAccountId: string;
  planVersionId: string;
  commercialProposalId: string | null;
  predecessorSubscriptionId?: string | null;
  replacesCancelledSuccessorId?: string | null;
  status: SubscriptionStatus;
  startsAt: Date;
  endsAt: Date | null;
  lockVersion: number;
  createdAt: Date;
  updatedAt: Date;
  contractBillingCadence: BillingCadence | null;
  contractCurrency: string | null;
  contractBaseAmountCents: number | null;
  contractIncludedFullUsers: number | null;
  contractAdditionalUserRateCents: number | null;
  contractStorageAllowanceGb: number | null;
  contractTermsNote: string | null;
}

export interface EntitlementResolution {
  organizationId: string;
  featureKey: string;
  entitled: boolean;
  source: "OVERRIDE_ENABLE" | "OVERRIDE_DISABLE" | "PLAN" | "NONE";
  customerAccountId: string | null;
  subscriptionId: string | null;
  planVersionId: string | null;
}

const SUBSCRIPTION_TRANSITIONS: Readonly<Record<SubscriptionStatus, readonly SubscriptionStatus[]>> = {
  PENDING: ["ACTIVE", "CANCELLED"],
  ACTIVE: ["SUSPENDED", "CANCELLED", "EXPIRED"],
  SUSPENDED: ["ACTIVE", "CANCELLED", "EXPIRED"],
  CANCELLED: [],
  EXPIRED: [],
};

import { priceInvoicePeriod, readInvoicePricingAmendments, readInvoiceTerms, scheduledInvoicePeriods } from "./invoice-billing-schedule";

type InvoiceRegisterRow = {
  id: string; invoiceNumber: string; customerName: string; customerCode: string; subscriptionId: string;
  periodStartsAt: Date; periodEndsAt: Date; currency: string; baseAmountCents: number; status: string;
  createdAt: Date; issuedAt: Date | null; dueAt: Date | null; voidedAt: Date | null;
  replacesInvoiceNumber: string | null;
  paidCents: number; creditCents: number; isOverdue: boolean; voidDisposition: InvoiceVoidDisposition | null;
};

export type InvoiceRegisterTotals = {
  currency: string;
  draftCount: string;
  issuedCount: string;
  voidedCount: string;
  issuedCents: string;
  paidCents: string;
  creditCents: string;
  outstandingCents: string;
};

type InvoiceRegisterFilters = {
  search: string;
  customerAccountId?: string;
  subscriptionId?: string;
  invoiceId?: string;
  status?: "DRAFT" | "ISSUED" | "VOIDED" | "OUTSTANDING";
  currency?: string;
  issuedStart?: string;
  issuedEnd?: string;
  dueStart?: string;
  dueEnd?: string;
  sort?: "DUE_ASC";
  aging?: Pick<ReceivablesInvoiceFilter, "currency" | "bucket">;
};

type LedgerCommandRow = { id: string; reason: string; createdByIdentityId: string };

function confirmLedgerReplay(
  previous: LedgerCommandRow, context: PlatformAuthorizationContext, reason: string, conflict: string,
) {
  if (previous.createdByIdentityId !== context.platformIdentityId || previous.reason !== reason.trim()) {
    throw new SubscriptionValidationError(conflict);
  }
  return { id: previous.id, replayed: true };
}

const invoiceAgeInUtcDays = Prisma.sql`(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date - (i."dueAt" AT TIME ZONE 'UTC')::date`;

export class SubscriptionCatalogService {
  async accountsReceivableAging(context: PlatformAuthorizationContext, customerAccountId?: string) {
    requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
    return db.$transaction(
      tx => readReceivablesAging(tx, customerAccountId),
      { isolationLevel: "RepeatableRead" },
    );
  }

  async exportAccountsReceivableAging(
    context: PlatformAuthorizationContext,
    { customerAccountId, search }: { customerAccountId?: string; search: string },
  ) {
    requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
    return db.$transaction(async tx => {
      if (customerAccountId) {
        const accounts = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "CustomerAccount" WHERE "id" = ${customerAccountId}::uuid
        `;
        if (!accounts.length) throw new CustomerAccountNotFoundError();
      }
      const { rows, asOf } = await readReceivablesAging(tx, customerAccountId, { search });
      if (rows.length > receivablesExportLimit) {
        throw new SubscriptionValidationError("More than 10,000 aging rows match. Narrow the filter and try again.");
      }
      const csv = commercialCsv([
        ["Retrieved UTC", "Customer code", "Customer", "Currency", "Open invoices", ...receivablesAgingColumns.map(([, label]) => label)],
        ...rows.map(row => [
          asOf, row.customerCode, row.customerName, row.currency, row.invoiceCount,
          ...receivablesAgingColumns.map(([field]) => formatReceivablesAmount(row[field])),
        ]),
      ]);
      await writePlatformAudit(tx, context, "invoice.aging.exported", "ReceivablesAgingExport", randomUUID(),
        "Download accounts receivable aging", {
          scope: customerAccountId ? "CUSTOMER" : "PORTFOLIO",
          customerAccountId: customerAccountId ?? null,
          filtered: Boolean(search),
          format: "csv",
          asOf,
          rowCount: rows.length,
          sha256: createHash("sha256").update(csv).digest("hex"),
        });
      return csv;
    }, { isolationLevel: "RepeatableRead" });
  }

  async customerBillingSummary(context:PlatformAuthorizationContext,customerAccountId:string) {
    requirePlatformAuthorization(context,{permission:"platform.subscription.read"});
    return db.$queryRaw<Array<{currency:string;invoiceCount:string;invoicedCents:string;paidCents:string;creditCents:string;outstandingCents:string;overdueCents:string;overdueCount:string;dueSoonCents:string}>>(Prisma.sql`
      WITH balances AS (
        SELECT i."currency",i."baseAmountCents",${invoiceAgeInUtcDays} AS days,
          COALESCE((SELECT SUM(p."amountCents") FROM "CommercialPayment" p WHERE p."invoiceId"=i."id" AND NOT EXISTS (SELECT 1 FROM "CommercialPaymentReversal" r WHERE r."paymentId"=p."id")),0) AS paid,
          COALESCE((SELECT SUM(c."amountCents") FROM "CommercialInvoiceCredit" c WHERE c."invoiceId"=i."id" AND NOT EXISTS (SELECT 1 FROM "CommercialCreditReversal" r WHERE r."creditId"=c."id")),0) AS credits
        FROM "CommercialInvoice" i WHERE i."customerAccountId"=${customerAccountId}::uuid AND i."status"='ISSUED'
      ), net AS (SELECT *, "baseAmountCents"-paid-credits AS remaining FROM balances)
      SELECT "currency",COUNT(*)::text AS "invoiceCount",SUM("baseAmountCents")::text AS "invoicedCents",
        SUM(paid)::text AS "paidCents",SUM(credits)::text AS "creditCents",SUM(remaining)::text AS "outstandingCents",
        COALESCE(SUM(remaining) FILTER (WHERE days > 0 AND remaining > 0),0)::text AS "overdueCents",
        COALESCE(SUM(remaining) FILTER (WHERE days BETWEEN ${1 - invoiceDueWindowDays} AND 0 AND remaining > 0),0)::text AS "dueSoonCents",
        COUNT(*) FILTER (WHERE days > 0 AND remaining > 0)::text AS "overdueCount"
      FROM net GROUP BY "currency" ORDER BY "currency"
    `);
  }

  async reverseInvoiceCredit(context:PlatformAuthorizationContext,input:{creditId:string;reason:string}) {
    requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
    validateReason(input.reason);
    return db.$transaction(async tx=>{
      const credits=await tx.$queryRaw<Array<{id:string;invoiceId:string;amountCents:number}>>(Prisma.sql`
        SELECT c."id",c."invoiceId",c."amountCents" FROM "CommercialInvoiceCredit" c JOIN "CommercialInvoice" i ON i."id"=c."invoiceId"
        WHERE c."id"=${input.creditId}::uuid AND i."status"='ISSUED' FOR UPDATE OF i
      `);
      if(!credits.length) throw new SubscriptionValidationError("Credit on issued invoice required");
      const credit=credits[0];
      const [prior] = await tx.$queryRaw<LedgerCommandRow[]>(Prisma.sql`
        SELECT "id","reason","createdByIdentityId" FROM "CommercialCreditReversal" WHERE "creditId" = ${credit.id}::uuid
      `);
      if (prior) return confirmLedgerReplay(prior, context, input.reason, "Credit already reversed with a different actor or reason");
      const [mapped] = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT 1 AS "linked" FROM "CommercialAccountingCreditMap" WHERE "creditId" = ${credit.id}::uuid LIMIT 1
      `);
      if (mapped) throw new SubscriptionValidationError("This credit is linked to an accounting provider and requires accounting review");
      const rows=await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`
        INSERT INTO "CommercialCreditReversal" ("creditId","reason","createdByIdentityId")
        VALUES (${credit.id}::uuid,${input.reason.trim()},${context.platformIdentityId}::uuid)
        ON CONFLICT ("creditId") DO NOTHING RETURNING "id"
      `);
      if(!rows.length) throw new SubscriptionValidationError("Credit already reversed");
      await writePlatformAudit(tx,context,"invoice.credit.reversed","CommercialCreditReversal",rows[0].id,input.reason,{creditId:credit.id,invoiceId:credit.invoiceId,amountCents:credit.amountCents});
      return { id: rows[0].id, replayed: false };
    });
  }

  async recordInvoiceCredit(context:PlatformAuthorizationContext,input:{invoiceId:string;amountCents:number;reference:string;reason:string}) {
    requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
    validateReason(input.reason);
    if (!input.reference.trim() || input.reference.trim().length>200 || !Number.isSafeInteger(input.amountCents) || input.amountCents<=0 || input.amountCents>2147483647) throw new SubscriptionValidationError("Valid credit amount and reference required");
    return db.$transaction(async tx=>{
      const invoices=await tx.$queryRaw<Array<{id:string;currency:string}>>(Prisma.sql`SELECT "id","currency" FROM "CommercialInvoice" WHERE "id"=${input.invoiceId}::uuid AND "status"='ISSUED' FOR UPDATE`);
      if(!invoices.length) throw new SubscriptionValidationError("Issued invoice required");
      const invoice=invoices[0];
      const [prior] = await tx.$queryRaw<(LedgerCommandRow & {
        amountCents: number; reversed: boolean; providerManaged: boolean;
      })[]>(Prisma.sql`
        SELECT c."id",c."amountCents",c."reason",c."createdByIdentityId",
          EXISTS (SELECT 1 FROM "CommercialCreditReversal" r WHERE r."creditId" = c."id") AS "reversed",
          EXISTS (SELECT 1 FROM "CommercialAccountingCreditMap" m WHERE m."creditId" = c."id") AS "providerManaged"
        FROM "CommercialInvoiceCredit" c WHERE c."invoiceId" = ${invoice.id}::uuid AND c."reference" = ${input.reference.trim()}
      `);
      if (prior) {
        if (prior.reversed) throw new SubscriptionValidationError("This credit reference was already recorded and reversed");
        const conflict = "Credit reference is already associated with a different entry";
        if (prior.providerManaged || prior.amountCents !== input.amountCents) throw new SubscriptionValidationError(conflict);
        return confirmLedgerReplay(prior, context, input.reason, conflict);
      }
      const totals=await tx.$queryRaw<Array<{remaining:string}>>(Prisma.sql`SELECT commercial_invoice_remaining(${invoice.id}::uuid)::text AS remaining`);
      if(input.amountCents>Number(totals[0].remaining)) throw new SubscriptionValidationError("Credit exceeds remaining invoice balance");
      const rows=await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`
        INSERT INTO "CommercialInvoiceCredit" ("invoiceId","amountCents","reference","reason","createdByIdentityId")
        VALUES (${invoice.id}::uuid,${input.amountCents},${input.reference.trim()},${input.reason.trim()},${context.platformIdentityId}::uuid)
        ON CONFLICT ("invoiceId","reference") DO NOTHING RETURNING "id"
      `);
      if(!rows.length) throw new SubscriptionValidationError("Credit reference already recorded");
      await writePlatformAudit(tx,context,"invoice.credit.recorded","CommercialInvoiceCredit",rows[0].id,input.reason,{invoiceId:invoice.id,amountCents:input.amountCents,currency:invoice.currency});
      return { id: rows[0].id, replayed: false };
    });
  }
  async listInvoiceCredits(context: PlatformAuthorizationContext, { invoiceId, before, search, limit }: InvoiceLedgerHistoryQuery) {
    requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
    return db.$queryRaw<Array<{ id: string; amountCents: number; reference: string; reason: string;
      createdAt: Date; reversedAt: Date | null; reversalReason: string | null; providerManaged: boolean }>>(Prisma.sql`
      SELECT c."id",c."amountCents",c."reference",c."reason",c."createdAt",r."createdAt" AS "reversedAt",r."reason" AS "reversalReason",
        EXISTS (SELECT 1 FROM "CommercialAccountingCreditMap" m WHERE m."creditId" = c."id") AS "providerManaged"
      FROM "CommercialInvoiceCredit" c LEFT JOIN "CommercialCreditReversal" r ON r."creditId" = c."id"
      WHERE c."invoiceId" = ${invoiceId}::uuid
        ${search ? Prisma.sql`AND strpos(lower(c."reference"), lower(${search})) > 0` : Prisma.empty}
        ${before ? Prisma.sql`AND (c."createdAt", c."id") < (
          SELECT cursor."createdAt", cursor."id" FROM "CommercialInvoiceCredit" cursor
          WHERE cursor."id" = ${before}::uuid AND cursor."invoiceId" = c."invoiceId"
        )` : Prisma.empty}
      ORDER BY c."createdAt" DESC, c."id" DESC
      LIMIT ${limit + 1}
    `);
  }

  async reverseInvoicePayment(context:PlatformAuthorizationContext,input:{paymentId:string;reason:string}) {
    requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
    validateReason(input.reason);
    return db.$transaction(async tx=>{
      const rows=await tx.$queryRaw<Array<{id:string;invoiceId:string;amountCents:number}>>(Prisma.sql`
        SELECT p."id",p."invoiceId",p."amountCents" FROM "CommercialPayment" p JOIN "CommercialInvoice" i ON i."id"=p."invoiceId"
        WHERE p."id"=${input.paymentId}::uuid AND i."status"='ISSUED' FOR UPDATE OF i
      `);
      if(!rows.length) throw new SubscriptionValidationError("Payment on issued invoice required");
      const payment=rows[0];
      const [prior] = await tx.$queryRaw<LedgerCommandRow[]>(Prisma.sql`
        SELECT "id","reason","createdByIdentityId" FROM "CommercialPaymentReversal" WHERE "paymentId" = ${payment.id}::uuid
      `);
      if (prior) return confirmLedgerReplay(prior, context, input.reason, "Payment already reversed with a different actor or reason");
      const [mapped] = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT 1 AS "linked" FROM "CommercialAccountingPaymentMap" WHERE "paymentId" = ${payment.id}::uuid LIMIT 1
      `);
      if (mapped) throw new SubscriptionValidationError("This payment is linked to an accounting provider and requires accounting review");
      const reversals=await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`
        INSERT INTO "CommercialPaymentReversal" ("paymentId","reason","createdByIdentityId")
        VALUES (${payment.id}::uuid,${input.reason.trim()},${context.platformIdentityId}::uuid)
        ON CONFLICT ("paymentId") DO NOTHING RETURNING "id"
      `);
      if(!reversals.length) throw new SubscriptionValidationError("Payment already reversed");
      await writePlatformAudit(tx,context,"invoice.payment.reversed","CommercialPaymentReversal",reversals[0].id,input.reason,{paymentId:payment.id,invoiceId:payment.invoiceId,amountCents:payment.amountCents});
      return { id: reversals[0].id, replayed: false };
    });
  }

  async listInvoicePayments(context: PlatformAuthorizationContext, { invoiceId, before, search, limit }: InvoiceLedgerHistoryQuery) {
    requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
    return db.$queryRaw<Array<{ id: string; amountCents: number; receivedAt: Date; method: string; reference: string;
      reversedAt: Date | null; reversalReason: string | null; providerManaged: boolean }>>(Prisma.sql`
      SELECT p."id",p."amountCents",p."receivedAt",p."method",p."reference",r."createdAt" AS "reversedAt",r."reason" AS "reversalReason",
        EXISTS (SELECT 1 FROM "CommercialAccountingPaymentMap" m WHERE m."paymentId" = p."id") AS "providerManaged"
      FROM "CommercialPayment" p LEFT JOIN "CommercialPaymentReversal" r ON r."paymentId" = p."id"
      WHERE p."invoiceId" = ${invoiceId}::uuid
        ${search ? Prisma.sql`AND strpos(lower(p."reference"), lower(${search})) > 0` : Prisma.empty}
        ${before ? Prisma.sql`AND (p."receivedAt", p."id") < (
          SELECT cursor."receivedAt", cursor."id" FROM "CommercialPayment" cursor
          WHERE cursor."id" = ${before}::uuid AND cursor."invoiceId" = p."invoiceId"
        )` : Prisma.empty}
      ORDER BY p."receivedAt" DESC, p."id" DESC
      LIMIT ${limit + 1}
    `);
  }

  async recordInvoicePayment(context: PlatformAuthorizationContext, input:{invoiceId:string;amountCents:number;receivedAt:Date;method:"ACH"|"CHECK"|"WIRE"|"CARD"|"OTHER";reference:string;reason:string}) {
    requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
    validateReason(input.reason);
    validateText(input.reference,"Payment reference",200);
    if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0 || input.amountCents > 2147483647 || !Number.isFinite(input.receivedAt.getTime()) || input.receivedAt > new Date()) throw new SubscriptionValidationError("Positive payment amount and valid receipt date required");
    return db.$transaction(async tx => {
      const invoices = await tx.$queryRaw<Array<{id:string;status:string;baseAmountCents:number;currency:string}>>(Prisma.sql`
        SELECT "id","status","baseAmountCents","currency" FROM "CommercialInvoice" WHERE "id" = ${input.invoiceId}::uuid FOR UPDATE
      `);
      const invoice = invoices[0];
      if (!invoice || invoice.status !== "ISSUED") throw new SubscriptionValidationError("Issued invoice required");
      const [prior] = await tx.$queryRaw<(LedgerCommandRow & {
        amountCents: number; receivedAt: Date; method: string; reversed: boolean; providerManaged: boolean;
      })[]>(Prisma.sql`
        SELECT p."id",p."amountCents",p."receivedAt",p."method",p."reason",p."createdByIdentityId",
          EXISTS (SELECT 1 FROM "CommercialPaymentReversal" r WHERE r."paymentId" = p."id") AS "reversed",
          EXISTS (SELECT 1 FROM "CommercialAccountingPaymentMap" m WHERE m."paymentId" = p."id") AS "providerManaged"
        FROM "CommercialPayment" p WHERE p."invoiceId" = ${invoice.id}::uuid AND p."reference" = ${input.reference.trim()}
      `);
      if (prior) {
        if (prior.reversed) throw new SubscriptionValidationError("This payment reference was already recorded and reversed");
        const conflict = "Payment reference is already associated with a different entry";
        if (prior.providerManaged || prior.amountCents !== input.amountCents ||
            prior.receivedAt.getTime() !== input.receivedAt.getTime() || prior.method !== input.method) {
          throw new SubscriptionValidationError(conflict);
        }
        return confirmLedgerReplay(prior, context, input.reason, conflict);
      }
      const totals = await tx.$queryRaw<Array<{remaining:string}>>(Prisma.sql`SELECT commercial_invoice_remaining(${invoice.id}::uuid)::text AS remaining`);
      if (input.amountCents > Number(totals[0].remaining)) throw new SubscriptionValidationError("Payment exceeds remaining invoice balance");
      const payments = await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`
        INSERT INTO "CommercialPayment" ("invoiceId","amountCents","receivedAt","method","reference","reason","createdByIdentityId")
        VALUES (${invoice.id}::uuid,${input.amountCents},${input.receivedAt},${input.method},${input.reference.trim()},${input.reason.trim()},${context.platformIdentityId}::uuid)
        ON CONFLICT ("invoiceId","reference") DO NOTHING RETURNING "id"
      `);
      if (!payments.length) throw new SubscriptionValidationError("Payment reference already recorded for this invoice");
      await writePlatformAudit(tx,context,"invoice.payment.recorded","CommercialPayment",payments[0].id,input.reason,{invoiceId:invoice.id,amountCents:input.amountCents,currency:invoice.currency,receivedAt:input.receivedAt.toISOString(),method:input.method});
      return { id: payments[0].id, replayed: false };
    });
  }

  async transitionInvoice(context: PlatformAuthorizationContext, input: {invoiceId:string; action:"ISSUE"|"VOID"; expectedStatus:"DRAFT"|"ISSUED"; dueAt?:Date; reason:string}) {
    requirePlatformAuthorization(context, {permission:"platform.subscription.manage"});
    validateReason(input.reason);
    if (input.action === "VOID" && input.dueAt) throw new SubscriptionValidationError("Void does not accept a due date");
    const status = input.action === "ISSUE" ? "ISSUED" : "VOIDED";
    const action = "invoice." + status.toLowerCase();
    const dueAt = input.dueAt && Number.isFinite(input.dueAt.getTime()) ? input.dueAt.toISOString() : null;
    return db.$transaction(async tx => {
      const rows = await tx.$queryRaw<Array<{id:string;status:string;subscriptionId:string}>>(Prisma.sql`
        SELECT "id","status","subscriptionId" FROM "CommercialInvoice" WHERE "id" = ${input.invoiceId}::uuid FOR UPDATE
      `);
      const invoice = rows[0];
      if (invoice && invoice.status === status && invoice.status !== input.expectedStatus) {
        const [prior] = await tx.$queryRaw<{ cancelledExportCount: number }[]>`
          SELECT COALESCE(("metadata"->>'cancelledExportCount')::int, 0) AS "cancelledExportCount"
          FROM "PlatformAuditEvent"
          WHERE "entityType"='CommercialInvoice' AND "entityId"=${invoice.id}::uuid AND "action"=${action}
            AND "actorIdentityId"=${context.platformIdentityId}::uuid AND "actorMembershipId"=${context.platformMembershipId}::uuid
            AND "reason"=${input.reason.trim()} AND "metadata"->>'previousStatus'=${input.expectedStatus}
            AND ("metadata"->>'dueAt') IS NOT DISTINCT FROM ${dueAt}::text
          LIMIT 1
        `;
        if (prior) return { id: invoice.id, status, cancelledExportCount: prior.cancelledExportCount, replayed: true };
      }
      if (!invoice || invoice.status !== input.expectedStatus) throw new SubscriptionValidationError("Invoice status changed; refresh before retrying");
      const now = new Date();
      let cancelledExportCount = 0;
      if (input.action === "ISSUE") {
        if (invoice.status !== "DRAFT" || !input.dueAt || !Number.isFinite(input.dueAt.getTime()) || input.dueAt < now) throw new SubscriptionValidationError("Draft invoice and future payment due date required");
        const eligible = await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`
          SELECT s."id" FROM "Subscription" s JOIN "CustomerAccount" ca ON ca."id" = s."customerAccountId"
          WHERE s."id" = ${invoice.subscriptionId}::uuid AND s."status" = 'ACTIVE' AND ca."status" = 'ACTIVE' AND ca."organizationId" IS NOT NULL
          FOR UPDATE OF s,ca
        `);
        if (!eligible.length) throw new SubscriptionValidationError("Active linked customer subscription required");
        await tx.$executeRaw(Prisma.sql`UPDATE "CommercialInvoice" SET "status" = 'ISSUED', "issuedAt" = ${now}, "dueAt" = ${input.dueAt} WHERE "id" = ${invoice.id}::uuid`);
      } else {
        const [review] = await tx.$queryRaw<{ disposition: InvoiceVoidDisposition }[]>(Prisma.sql`
          SELECT commercial_invoice_void_disposition(${invoice.id}::uuid) AS "disposition"
        `);
        if (review.disposition === "PAYMENT_OR_CREDIT_HISTORY" || review.disposition === "ACCOUNTING_REVIEW") {
          throw new SubscriptionValidationError(invoiceVoidBlockers[review.disposition]);
        }
        if (review.disposition === "CANCEL_UNATTEMPTED_EXPORT") {
          const cancelled = await tx.$queryRaw<{ id: string; connectionId: string }[]>(Prisma.sql`
            UPDATE "CommercialAccountingSyncJob" SET "status" = 'CANCELLED', "updatedAt" = CURRENT_TIMESTAMP
            WHERE "operation" = 'INVOICE_EXPORT' AND "sourceKey" = ${invoice.id}
              AND "status" = 'PENDING' AND "attemptCount" = 0
            RETURNING "id", "connectionId"
          `);
          for (const job of cancelled) {
            await writePlatformAudit(tx, context, "accounting.invoice.export.cancelled", "CommercialAccountingSyncJob", job.id,
              input.reason, { invoiceId: invoice.id, connectionId: job.connectionId, previousStatus: "PENDING", status: "CANCELLED" });
          }
          cancelledExportCount = cancelled.length;
        }
        await tx.$executeRaw(Prisma.sql`UPDATE "CommercialInvoice" SET "status" = 'VOIDED', "voidedAt" = ${now} WHERE "id" = ${invoice.id}::uuid`);
      }
      await writePlatformAudit(tx, context, action, "CommercialInvoice", invoice.id, input.reason, {
        previousStatus: invoice.status, status, dueAt, cancelledExportCount,
      });
      return { id: invoice.id, status, cancelledExportCount, replayed: false };
    });
  }

  async listInvoices(
    context: PlatformAuthorizationContext,
    { offset, ...filters }: InvoiceRegisterFilters & { offset: number },
    includeTotals: boolean,
  ): Promise<{ rows: InvoiceRegisterRow[]; totals?: InvoiceRegisterTotals[] }> {
    requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
    if (!includeTotals) return { rows: await this.readInvoiceRegister(db, filters, offset, 50) };
    return db.$transaction(async tx => {
      const rows = await this.readInvoiceRegister(tx, filters, offset, 50);
      const totals = await this.readInvoiceRegisterTotals(tx, filters);
      return { rows, totals };
    }, { isolationLevel: "RepeatableRead" });
  }

  private readInvoiceRegisterTotals(client: Pick<Prisma.TransactionClient, "$queryRaw">, filters: InvoiceRegisterFilters) {
    return client.$queryRaw<InvoiceRegisterTotals[]>(Prisma.sql`
      ${this.invoiceRegisterMatches(filters)}
      SELECT "currency",
        (COUNT(*) FILTER (WHERE "status" = 'DRAFT'))::text AS "draftCount",
        (COUNT(*) FILTER (WHERE "status" = 'ISSUED'))::text AS "issuedCount",
        (COUNT(*) FILTER (WHERE "status" = 'VOIDED'))::text AS "voidedCount",
        COALESCE(SUM("baseAmountCents") FILTER (WHERE "status" = 'ISSUED'), 0)::text AS "issuedCents",
        COALESCE(SUM("paidCents") FILTER (WHERE "status" = 'ISSUED'), 0)::text AS "paidCents",
        COALESCE(SUM("creditCents") FILTER (WHERE "status" = 'ISSUED'), 0)::text AS "creditCents",
        COALESCE(SUM("remainingCents") FILTER (WHERE "status" = 'ISSUED'), 0)::text AS "outstandingCents"
      FROM matches GROUP BY "currency" ORDER BY "currency"
    `);
  }

  async exportInvoiceRegister(
    context: PlatformAuthorizationContext,
    filters: InvoiceRegisterFilters,
    format: "csv" | "totals-csv" = "csv",
  ) {
    requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
    const totalsOnly = format === "totals-csv";
    return db.$transaction(async tx => {
      const csvRows = totalsOnly
        ? await this.invoiceRegisterTotalsCsvRows(tx, filters)
        : await this.invoiceRegisterDetailCsvRows(tx, filters);
      const csv = commercialCsv(csvRows);
      await writePlatformAudit(tx, context,
        totalsOnly ? "invoice.register.totals.exported" : "invoice.register.exported", "InvoiceRegisterExport", randomUUID(),
        totalsOnly ? "Download invoice register totals" : "Download invoice register", {
          customerAccountId: filters.customerAccountId ?? null,
          subscriptionId: filters.subscriptionId ?? null,
          invoiceId: filters.invoiceId ?? null,
          status: filters.status ?? null,
          aging: filters.aging ?? null,
          ...(filters.currency ? { currency: filters.currency } : {}),
          ...(filters.issuedStart ? { issuedStart: filters.issuedStart } : {}),
          ...(filters.issuedEnd ? { issuedEnd: filters.issuedEnd } : {}),
          ...(filters.dueStart ? { dueStart: filters.dueStart } : {}),
          ...(filters.dueEnd ? { dueEnd: filters.dueEnd } : {}),
          ...(filters.sort ? { sort: filters.sort } : {}),
          searched: Boolean(filters.search),
          rowCount: csvRows.length - 1,
          sha256: createHash("sha256").update(csv).digest("hex"),
        });
      return csv;
    }, { isolationLevel: "RepeatableRead" });
  }

  private async invoiceRegisterTotalsCsvRows(tx: Prisma.TransactionClient, filters: InvoiceRegisterFilters) {
    const totals = await this.readInvoiceRegisterTotals(tx, filters);
    return [
      ["Currency", "Draft invoices", "Issued invoices", "Voided invoices", "Issued amount (cents)",
        "Net payments (cents)", "Net credits (cents)", "Outstanding balance (cents)"],
      ...totals.map(row => [
        row.currency, row.draftCount, row.issuedCount, row.voidedCount, row.issuedCents,
        row.paidCents, row.creditCents, row.outstandingCents,
      ]),
    ];
  }

  private async invoiceRegisterDetailCsvRows(tx: Prisma.TransactionClient, filters: InvoiceRegisterFilters) {
    const limit = 10_000;
    const rows = await this.readInvoiceRegister(tx, filters, 0, limit, false);
    if (rows.length > limit) throw new SubscriptionValidationError("More than 10,000 invoices match. Narrow the filters and try again.");
    return [
      ["Invoice", "Customer code", "Customer", "Status", "Currency", "Invoice amount (cents)",
        "Net payments (cents)", "Net credits (cents)", "Balance due (cents)", "Overdue",
        "Period start (UTC)", "Period end (UTC)", "Issued (UTC)", "Due (UTC)", "Voided (UTC)", "Replaces draft"],
      ...rows.map(row => [
        row.invoiceNumber, row.customerCode, row.customerName, row.status, row.currency, row.baseAmountCents,
        row.paidCents, row.creditCents, row.status === "ISSUED" ? row.baseAmountCents - row.paidCents - row.creditCents : null,
        row.status === "ISSUED" ? (row.isOverdue ? "Yes" : "No") : null,
        row.periodStartsAt.toISOString(), row.periodEndsAt.toISOString(), row.issuedAt?.toISOString(),
        row.dueAt?.toISOString(), row.voidedAt?.toISOString(), row.replacesInvoiceNumber,
      ]),
    ];
  }

  private invoiceRegisterMatches(
    { search, customerAccountId, subscriptionId, invoiceId, status, aging, currency, issuedStart, issuedEnd, dueStart, dueEnd }: InvoiceRegisterFilters,
  ) {
    if (aging && !customerAccountId) throw new SubscriptionValidationError("Select a customer for the aging filter");
    const selectedCurrency = aging?.currency ?? currency;
    if (selectedCurrency && !customerAccountId) throw new SubscriptionValidationError("Select a customer for the currency filter");
    const pattern = "%" + search.replace(/[\\%_]/g, value => "\\" + value) + "%";
    const outstanding = status === "OUTSTANDING";
    const lifecycleStatus = outstanding ? "ISSUED" : status;
    const bucket = aging && clientAgingBuckets.find(({ key }) => key === aging.bucket);
    return Prisma.sql`
      WITH invoices AS (
        SELECT i."id", i."invoiceNumber"::text, i."invoiceNumber" AS invoice_order,
          ca."displayName" AS "customerName", ca."accountCode" AS "customerCode",
          i."subscriptionId", i."periodStartsAt", i."periodEndsAt", i."currency",
          i."baseAmountCents", i."status", i."createdAt", i."issuedAt", i."dueAt", i."voidedAt",
          predecessor."invoiceNumber"::text AS "replacesInvoiceNumber",
          ${invoiceAgeInUtcDays} AS days,
          COALESCE((SELECT SUM(p."amountCents") FROM "CommercialPayment" p
            WHERE p."invoiceId" = i."id" AND NOT EXISTS (
              SELECT 1 FROM "CommercialPaymentReversal" r WHERE r."paymentId" = p."id"
            )),0)::integer AS "paidCents",
          COALESCE((SELECT SUM(c."amountCents") FROM "CommercialInvoiceCredit" c
            WHERE c."invoiceId" = i."id" AND NOT EXISTS (
              SELECT 1 FROM "CommercialCreditReversal" r WHERE r."creditId" = c."id"
            )),0)::integer AS "creditCents"
        FROM "CommercialInvoice" i JOIN "CustomerAccount" ca ON ca."id" = i."customerAccountId"
        LEFT JOIN "CommercialInvoice" predecessor ON predecessor."id" = i."replacesInvoiceId"
        WHERE (ca."displayName" ILIKE ${pattern} OR ca."accountCode" ILIKE ${pattern} OR i."invoiceNumber"::text ILIKE ${pattern})
          ${customerAccountId ? Prisma.sql`AND i."customerAccountId" = ${customerAccountId}::uuid` : Prisma.empty}
          ${subscriptionId ? Prisma.sql`AND i."subscriptionId" = ${subscriptionId}::uuid` : Prisma.empty}
          ${invoiceId ? Prisma.sql`AND i."id" = ${invoiceId}::uuid` : Prisma.empty}
          ${lifecycleStatus ? Prisma.sql`AND i."status" = ${lifecycleStatus}` : Prisma.empty}
          ${utcDateFilter(Prisma.sql`i."issuedAt"`, { start: issuedStart, end: issuedEnd })}
          ${utcDateFilter(Prisma.sql`i."dueAt"`, { start: dueStart, end: dueEnd })}
          ${selectedCurrency ? Prisma.sql`AND i."currency" = ${selectedCurrency}` : Prisma.empty}
          ${aging ? Prisma.sql`AND i."status" = 'ISSUED'` : Prisma.empty}
      ), balances AS (
        SELECT *, "baseAmountCents" - "paidCents" - "creditCents" AS "remainingCents" FROM invoices
      ), matches AS (
        SELECT * FROM balances
        WHERE true
          ${aging || outstanding ? Prisma.sql`AND "remainingCents" > 0` : Prisma.empty}
          ${aging?.bucket === "OVERDUE" ? Prisma.sql`AND days > 0` : Prisma.empty}
          ${bucket && bucket.min !== null ? Prisma.sql`AND days >= ${bucket.min}` : Prisma.empty}
          ${bucket && bucket.max !== null ? Prisma.sql`AND days <= ${bucket.max}` : Prisma.empty}
      )
    `;
  }

  private async readInvoiceRegister(
    client: Pick<Prisma.TransactionClient, "$queryRaw">,
    filters: InvoiceRegisterFilters,
    offset: number,
    limit: number,
    includeVoidDisposition = true,
  ) {
    return client.$queryRaw<InvoiceRegisterRow[]>(Prisma.sql`
      ${this.invoiceRegisterMatches(filters)}
      SELECT "id", "invoiceNumber", "customerName", "customerCode", "subscriptionId", "periodStartsAt", "periodEndsAt",
        "currency", "baseAmountCents", "status", "createdAt", "issuedAt", "dueAt", "voidedAt", "replacesInvoiceNumber", "paidCents", "creditCents",
        COALESCE("status" = 'ISSUED' AND "remainingCents" > 0 AND days > 0, false) AS "isOverdue",
        ${includeVoidDisposition ? Prisma.sql`commercial_invoice_void_disposition("id")` : Prisma.sql`NULL::text`} AS "voidDisposition"
      FROM matches
      ORDER BY ${filters.sort === "DUE_ASC" ? Prisma.sql`"dueAt" ASC NULLS LAST,` : Prisma.empty} invoice_order DESC LIMIT ${limit + 1} OFFSET ${offset}
    `);
  }

  async cancelSeatAmendment(context: PlatformAuthorizationContext, input: {
    subscriptionId: string;
    amendmentId: string;
    reason: string;
  }) {
    requirePlatformAuthorization(context, { permission: "platform.subscription.manage" });
    validateReason(input.reason);
    return db.$transaction(async tx => {
      const [amendment] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT a."id"
        FROM "SubscriptionSeatAmendment" a JOIN "Subscription" s ON s."id" = a."subscriptionId"
        WHERE s."id" = ${input.subscriptionId}::uuid AND a."id" = ${input.amendmentId}::uuid
        FOR UPDATE OF s
      `;
      if (!amendment) throw new SubscriptionNotFoundError();

      const [decision] = await tx.$queryRaw<Array<{ decision: string; activated: boolean }>>`
        SELECT d."decision", (x."amendmentId" IS NOT NULL) AS activated
        FROM "SubscriptionSeatAmendmentDecision" d
        LEFT JOIN "SubscriptionSeatAmendmentActivation" x ON x."amendmentId" = d."amendmentId"
        WHERE d."amendmentId" = ${amendment.id}::uuid
      `;
      if (decision?.decision !== "APPROVED" || decision.activated) {
        throw new SubscriptionConflictError("Only approved, unactivated amendments can be cancelled");
      }

      const [cancellation] = await tx.$queryRaw<Array<{ amendmentId: string; createdAt: Date }>>`
        INSERT INTO "SubscriptionSeatAmendmentCancellation" ("amendmentId", "actorIdentityId", "reason")
        VALUES (${amendment.id}::uuid, ${context.platformIdentityId}::uuid, ${input.reason.trim()})
        ON CONFLICT ("amendmentId") DO NOTHING
        RETURNING "amendmentId", "createdAt"
      `;
      if (!cancellation) throw new SubscriptionConflictError("Amendment already cancelled");
      await writePlatformAudit(tx, context, "subscription.seat_amendment.cancelled",
        "SubscriptionSeatAmendment", amendment.id, input.reason, {
          subscriptionId: input.subscriptionId,
          cancelledAt: cancellation.createdAt.toISOString(),
        });
      return { amendmentId: amendment.id, status: "CANCELLED", cancelledAt: cancellation.createdAt };
    });
  }

  async createDraftInvoice(context: PlatformAuthorizationContext, input: {
    subscriptionId: string; periodStartsAt: Date; reason: string;
    expectedPrice?: { currency: string; baseAmountCents: number };
    replacesInvoiceId?: string;
  }) {
    requirePlatformAuthorization(context, { permission: "platform.subscription.manage" });
    validateReason(input.reason);
    if (!Number.isFinite(input.periodStartsAt.getTime())) throw new SubscriptionValidationError("Select a complete scheduled billing period");
    return db.$transaction(async tx => {
      const subscription = await readInvoiceTerms(tx, input.subscriptionId, true);
      if (!subscription?.canDraft) throw new SubscriptionValidationError("Active linked customer subscription required");
      const matchesPrice = (currency: string, baseAmountCents: number) =>
        !input.expectedPrice || (input.expectedPrice.currency === currency && input.expectedPrice.baseAmountCents === baseAmountCents);
      const replacesInvoiceId = input.replacesInvoiceId ?? null;
      const [prior] = await tx.$queryRaw<{
        id: string; invoiceNumber: string; status: string; matches: boolean; currency: string; baseAmountCents: number;
        issuedAt: Date | null; periodEndsAt: Date; replacesInvoiceId: string | null;
      }[]>`
        SELECT i."id", i."invoiceNumber"::text AS "invoiceNumber", i."status", i."currency", i."baseAmountCents",
          i."issuedAt", i."periodEndsAt", i."replacesInvoiceId",
          (i."createdByIdentityId"=${context.platformIdentityId}::uuid AND i."reason"=${input.reason.trim()} AND EXISTS (
            SELECT 1 FROM "PlatformAuditEvent" a
            WHERE a."entityType"='CommercialInvoice' AND a."entityId"=i."id" AND a."action"='invoice.draft.created'
              AND a."actorIdentityId"=${context.platformIdentityId}::uuid AND a."actorMembershipId"=${context.platformMembershipId}::uuid
          )) AS "matches"
        FROM "CommercialInvoice" i
        WHERE i."subscriptionId"=${subscription.id}::uuid AND i."periodStartsAt"=${input.periodStartsAt}
          AND NOT EXISTS (SELECT 1 FROM "CommercialInvoice" successor WHERE successor."replacesInvoiceId" = i."id")
      `;
      if (prior?.status === "DRAFT" && prior.matches && prior.replacesInvoiceId === replacesInvoiceId
        && matchesPrice(prior.currency, prior.baseAmountCents)) {
        return { id: prior.id, invoiceNumber: prior.invoiceNumber, status: prior.status, replayed: true };
      }
      if (replacesInvoiceId) {
        if (!prior || prior.id !== replacesInvoiceId || prior.status !== "VOIDED" || prior.issuedAt) {
          throw new SubscriptionConflictError("The selected draft is no longer eligible for replacement. Refresh the billing schedule.");
        }
      } else if (prior) {
        throw new SubscriptionValidationError("An invoice already exists for this billing period. Review it in the invoice register.");
      }
      const scheduledPeriod = scheduledInvoicePeriods(subscription).periods.find(p => p.startsAt === input.periodStartsAt.toISOString());
      if (!scheduledPeriod || scheduledPeriod.baseAmountCents === null) {
        throw new SubscriptionValidationError("Select a complete scheduled billing period");
      }
      if (prior && prior.periodEndsAt.toISOString() !== scheduledPeriod.endsAt) {
        throw new SubscriptionConflictError("The voided draft covers a different billing period. Review it in the invoice register.");
      }
      const amendments = await readInvoicePricingAmendments(tx, subscription.id);
      const pricing = priceInvoicePeriod(scheduledPeriod, subscription.cadence, amendments);
      if (pricing.baseAmountCents === null) throw new SubscriptionValidationError(pricing.blockReason ?? "Amendment pricing requires review");
      if (!matchesPrice(scheduledPeriod.currency, pricing.baseAmountCents)) {
        throw new SubscriptionConflictError("The billing period price changed. Refresh the billing schedule and review the amount.");
      }
      const period = { ...scheduledPeriod, baseAmountCents: pricing.baseAmountCents };
      const invoices = await tx.$queryRaw<Array<{id:string;invoiceNumber:string;status:string}>>(Prisma.sql`
        INSERT INTO "CommercialInvoice" ("subscriptionId","customerAccountId","periodStartsAt","periodEndsAt","currency","baseAmountCents","createdByIdentityId","reason","replacesInvoiceId")
        VALUES (${subscription.id}::uuid,${subscription.customerAccountId}::uuid,${new Date(period.startsAt)},${new Date(period.endsAt)},${period.currency},${period.baseAmountCents},${context.platformIdentityId}::uuid,${input.reason.trim()},${replacesInvoiceId}::uuid)
        RETURNING "id","invoiceNumber"::text,"status"
      `);
      await writePlatformAudit(tx, context, "invoice.draft.created", "CommercialInvoice", invoices[0].id, input.reason, {
        subscriptionId: subscription.id, customerAccountId: subscription.customerAccountId, ...period,
        ...(replacesInvoiceId ? { replacesInvoiceId } : {}),
      });
      return { ...invoices[0], replayed: false };
    });
  }

  async inspectCustomerEntitlements(context: PlatformAuthorizationContext, customerAccountId: string) {
    requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
    const customers = await db.$queryRaw<{ organizationId: string | null }[]>(Prisma.sql`
      SELECT "organizationId" FROM "CustomerAccount" WHERE "id" = ${customerAccountId}::uuid
    `);
    if (customers.length !== 1 || !customers[0].organizationId) {
      throw new SubscriptionValidationError("Select a customer with a linked laboratory");
    }
    const organizationId = customers[0].organizationId;
    const at = new Date();
    const features = await db.$queryRaw<{ key: string; name: string }[]>(Prisma.sql`
      SELECT "key", "name" FROM "Feature" WHERE "status" = 'ACTIVE' ORDER BY "key"
    `);
    const modules = [];
    for (const feature of features) {
      const resolution = await resolveCustomerEntitlement(organizationId, feature.key, at);
      if (resolution.customerAccountId && resolution.customerAccountId !== customerAccountId) {
        throw new SubscriptionConflictError("Customer linkage changed; refresh and retry");
      }
      modules.push({ ...resolution, name: feature.name });
    }
    return { customerAccountId, evaluatedAt: at, modules };
  }

  async listProducts(context: PlatformAuthorizationContext): Promise<ProductRecord[]> {
    requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
    return db.$queryRaw<ProductRecord[]>(Prisma.sql`
      SELECT "id", "code", "name", "description", "status"::text AS "status"
      FROM "Product" ORDER BY "code"
    `);
  }

  async createProduct(
    context: PlatformAuthorizationContext,
    input: { code: string; name: string; description?: string | null; reason: string },
  ): Promise<ProductRecord> {
    requirePlatformAuthorization(context, { permission: "platform.subscription.manage" });
    validateCode(input.code, "Product code");
    validateText(input.name, "Product name", 240);
    validateReason(input.reason);

    return db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<ProductRecord[]>(Prisma.sql`
        INSERT INTO "Product" ("id", "code", "name", "description")
        VALUES (gen_random_uuid(), ${input.code.trim()}, ${input.name.trim()}, ${input.description?.trim() || null})
        RETURNING "id", "code", "name", "description", "status"::text AS "status"
      `);
      await writePlatformAudit(tx, context, "catalog.product.created", "Product", rows[0].id, input.reason, {
        code: rows[0].code,
      });
      return rows[0];
    });
  }

  async createFeature(
    context: PlatformAuthorizationContext,
    input: { productId: string; key: string; name: string; description?: string | null; reason: string },
  ): Promise<FeatureRecord> {
    requirePlatformAuthorization(context, { permission: "platform.subscription.manage" });
    validateCode(input.key, "Feature key");
    validateText(input.name, "Feature name", 240);
    validateReason(input.reason);

    return db.$transaction(async (tx) => {
      await requireActiveOrDraftProduct(tx, input.productId);
      const rows = await tx.$queryRaw<FeatureRecord[]>(Prisma.sql`
        INSERT INTO "Feature" ("id", "productId", "key", "name", "description")
        VALUES (gen_random_uuid(), ${input.productId}::uuid, ${input.key.trim()}, ${input.name.trim()}, ${input.description?.trim() || null})
        RETURNING "id", "productId", "key", "name", "description", "status"::text AS "status"
      `);
      await writePlatformAudit(tx, context, "catalog.feature.created", "Feature", rows[0].id, input.reason, {
        key: rows[0].key,
        productId: rows[0].productId,
      });
      return rows[0];
    });
  }

  async createPlan(
    context: PlatformAuthorizationContext,
    input: { productId: string; code: string; name: string; description?: string | null; reason: string },
  ): Promise<PlanRecord> {
    requirePlatformAuthorization(context, { permission: "platform.subscription.manage" });
    validateCode(input.code, "Plan code");
    validateText(input.name, "Plan name", 240);
    validateReason(input.reason);

    return db.$transaction(async (tx) => {
      await requireActiveOrDraftProduct(tx, input.productId);
      const rows = await tx.$queryRaw<PlanRecord[]>(Prisma.sql`
        INSERT INTO "Plan" ("id", "productId", "code", "name", "description")
        VALUES (gen_random_uuid(), ${input.productId}::uuid, ${input.code.trim()}, ${input.name.trim()}, ${input.description?.trim() || null})
        RETURNING "id", "productId", "code", "name", "description", "status"::text AS "status"
      `);
      await writePlatformAudit(tx, context, "catalog.plan.created", "Plan", rows[0].id, input.reason, {
        code: rows[0].code,
        productId: rows[0].productId,
      });
      return rows[0];
    });
  }

  async createPlanVersion(
    context: PlatformAuthorizationContext,
    input: { planId: string; effectiveFrom?: Date | null; effectiveTo?: Date | null; reason: string },
  ): Promise<PlanVersionRecord> {
    requirePlatformAuthorization(context, { permission: "platform.subscription.manage" });
    validateReason(input.reason);
    validateWindow(input.effectiveFrom ?? null, input.effectiveTo ?? null);

    return db.$transaction(async (tx) => {
      const versions = await tx.$queryRaw<{ nextVersion: number }[]>(Prisma.sql`
        SELECT COALESCE(MAX("version"), 0) + 1 AS "nextVersion"
        FROM "PlanVersion" WHERE "planId" = ${input.planId}::uuid
      `);
      const rows = await tx.$queryRaw<PlanVersionRecord[]>(Prisma.sql`
        INSERT INTO "PlanVersion" ("id", "planId", "version", "effectiveFrom", "effectiveTo")
        SELECT gen_random_uuid(), p."id", ${versions[0].nextVersion}, ${input.effectiveFrom ?? null}, ${input.effectiveTo ?? null}
        FROM "Plan" p WHERE p."id" = ${input.planId}::uuid AND p."status" <> 'RETIRED'
        RETURNING "id", "planId", "version", "status"::text AS "status", "effectiveFrom", "effectiveTo", "activatedAt", "billingCadence"::text AS "billingCadence", "currency", "baseAmountCents", "includedFullUsers", "additionalUserRateCents", "storageAllowanceGb", "commercialMetadata"
      `);
      if (rows.length !== 1) throw new SubscriptionValidationError("Plan is not available for versioning");
      await writePlatformAudit(tx, context, "catalog.plan_version.created", "PlanVersion", rows[0].id, input.reason, {
        planId: rows[0].planId,
        version: rows[0].version,
      });
      return rows[0];
    });
  }

  async setDraftCommercialTerms(
    context: PlatformAuthorizationContext,
    input: { planVersionId: string; reason: string } & ({
      billingCadence: BillingCadence;
      currency: string;
      baseAmountCents: number;
      includedFullUsers: number;
      additionalUserRateCents?: number | null;
      storageAllowanceGb?: number | null;
      commercialMetadata?: Record<string, unknown>;
    } | TraceQmsDraftPricing),
  ): Promise<PlanVersionRecord> {
    requirePlatformAuthorization(context, { permission: "platform.subscription.manage" });
    validateReason(input.reason);
    const configuration = "packageCode" in input
      ? { governed: true, terms: governedDraftTerms(input) } as const
      : { governed: false, terms: input } as const;
    const { terms } = configuration;
    validateCommercialTerms(terms);
    if (!configuration.governed && Object.hasOwn(terms.commercialMetadata ?? {}, "traceQmsPricing")) {
      throw new SubscriptionValidationError("Apply the approved package to record Trace QMS pricing");
    }

    return db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<PlanVersionRecord[]>(Prisma.sql`
        UPDATE "PlanVersion"
        SET "billingCadence"=${terms.billingCadence}::"BillingCadence",
            "currency"=${terms.currency.trim().toUpperCase()},
            "baseAmountCents"=${terms.baseAmountCents},
            "includedFullUsers"=${terms.includedFullUsers},
            "additionalUserRateCents"=${terms.additionalUserRateCents ?? null},
            "storageAllowanceGb"=CASE WHEN ${configuration.governed} THEN "storageAllowanceGb" ELSE ${terms.storageAllowanceGb ?? null}::integer END,
            "commercialMetadata"=CASE WHEN ${configuration.governed}
              THEN "commercialMetadata" || ${JSON.stringify(terms.commercialMetadata ?? {})}::jsonb
              ELSE ${JSON.stringify(terms.commercialMetadata ?? {})}::jsonb END
        WHERE "id"=${input.planVersionId}::uuid AND "status"='DRAFT'
          AND (${configuration.governed} OR NOT ("commercialMetadata" ? 'traceQmsPricing'))
        RETURNING "id","planId","version","status"::text AS "status","effectiveFrom","effectiveTo","activatedAt",
          "billingCadence"::text AS "billingCadence","currency","baseAmountCents","includedFullUsers",
          "additionalUserRateCents","storageAllowanceGb","commercialMetadata"
      `);
      if (rows.length !== 1) {
        throw new SubscriptionValidationError("Commercial terms can only be changed on a draft plan version. Reapply approved pricing to edit a package draft.");
      }
      await writePlatformAudit(tx, context, "catalog.plan_version.commercial_terms.set", "PlanVersion", rows[0].id, input.reason, {
        billingCadence: rows[0].billingCadence,
        currency: rows[0].currency,
        baseAmountCents: rows[0].baseAmountCents,
        includedFullUsers: rows[0].includedFullUsers,
        additionalUserRateCents: rows[0].additionalUserRateCents,
        storageAllowanceGb: rows[0].storageAllowanceGb,
        ...(configuration.governed && { traceQmsPricing: configuration.terms.commercialMetadata.traceQmsPricing }),
      });
      return rows[0];
    });
  }

  async setDraftPlanFeature(
    context: PlatformAuthorizationContext,
    input: { planVersionId: string; featureId: string; enabled: boolean; reason: string },
  ): Promise<void> {
    requirePlatformAuthorization(context, { permission: "platform.subscription.manage" });
    validateReason(input.reason);

    await db.$transaction(async (tx) => {
      const compatible = await tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`
        SELECT true AS "ok"
        FROM "PlanVersion" pv
        INNER JOIN "Plan" p ON p."id" = pv."planId"
        INNER JOIN "Feature" f ON f."id" = ${input.featureId}::uuid
        WHERE pv."id" = ${input.planVersionId}::uuid
          AND pv."status" = 'DRAFT'
          AND f."productId" = p."productId"
          AND f."status" <> 'RETIRED'
        FOR UPDATE OF pv
      `);
      if (compatible.length !== 1) throw new SubscriptionValidationError("Feature is not compatible with the draft plan version");

      await tx.$executeRaw(Prisma.sql`
        INSERT INTO "PlanFeature" ("planVersionId", "featureId", "enabled")
        VALUES (${input.planVersionId}::uuid, ${input.featureId}::uuid, ${input.enabled})
        ON CONFLICT ("planVersionId", "featureId") DO UPDATE SET "enabled" = EXCLUDED."enabled"
      `);
      await writePlatformAudit(tx, context, "catalog.plan_feature.set", "PlanVersion", input.planVersionId, input.reason, {
        featureId: input.featureId,
        enabled: input.enabled,
      });
    });
  }

  async activatePlanVersion(
    context: PlatformAuthorizationContext,
    input: { planVersionId: string; reason: string; businessApprovalReason: string },
  ): Promise<PlanVersionRecord> {
    requirePlatformAuthorization(context, { permission: "platform.subscription.manage" });
    validateReason(input.reason);
    validateReason(input.businessApprovalReason);

    return db.$transaction(async (tx) => {
      const [version] = await tx.$queryRaw<{ moduleKeys: unknown; governedPackage: boolean }[]>(Prisma.sql`
        SELECT "commercialMetadata" ? 'traceQmsPricing' AS "governedPackage",
          "commercialMetadata"->'traceQmsPricing'->'moduleKeys' AS "moduleKeys"
        FROM "PlanVersion" WHERE "id" = ${input.planVersionId}::uuid AND "status" = 'DRAFT' FOR UPDATE
      `);
      if (version) {
        const moduleKeys = version.moduleKeys;
        const features = await lockEnabledPlanFeatures(tx, input.planVersionId);
        if (version.governedPackage && (!Array.isArray(moduleKeys) || moduleKeys.length === 0 ||
            features.length !== moduleKeys.length ||
            !features.every(({ key, active }) => active && moduleKeys.includes(key)))) {
          throw new SubscriptionValidationError("Enable exactly the selected modules using active catalog features before activation");
        }
      }
      const rows = await tx.$queryRaw<PlanVersionRecord[]>(Prisma.sql`
        UPDATE "PlanVersion"
        SET "status" = 'ACTIVE', "activatedAt" = CURRENT_TIMESTAMP,
            "businessApprovedAt" = CURRENT_TIMESTAMP,
            "businessApprovedByIdentityId" = ${context.platformIdentityId}::uuid,
            "businessApprovedByMembershipId" = ${context.platformMembershipId}::uuid,
            "businessApprovalReason" = ${input.businessApprovalReason.trim()}
        WHERE "id" = ${input.planVersionId}::uuid AND "status" = 'DRAFT'
          AND "billingCadence" IS NOT NULL AND "currency" IS NOT NULL AND "baseAmountCents" IS NOT NULL
        RETURNING "id", "planId", "version", "status"::text AS "status", "effectiveFrom", "effectiveTo", "activatedAt",
          "billingCadence"::text AS "billingCadence","currency","baseAmountCents","includedFullUsers",
          "additionalUserRateCents","storageAllowanceGb","commercialMetadata",
          "businessApprovedAt","businessApprovedByIdentityId","businessApprovedByMembershipId","businessApprovalReason"
      `);
      if (rows.length !== 1) throw new SubscriptionValidationError("Only a commercially complete draft plan version can be business-approved and activated");
      await tx.$executeRaw(Prisma.sql`UPDATE "Plan" SET "status" = 'ACTIVE', "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = ${rows[0].planId}::uuid AND "status" = 'DRAFT'`);
      await tx.$executeRaw(Prisma.sql`UPDATE "Product" p SET "status" = 'ACTIVE', "updatedAt" = CURRENT_TIMESTAMP FROM "Plan" pl WHERE pl."id" = ${rows[0].planId}::uuid AND pl."productId" = p."id" AND p."status" = 'DRAFT'`);
      await writePlatformAudit(tx, context, "catalog.plan_version.activated", "PlanVersion", rows[0].id, input.reason, {
        planId: rows[0].planId,
        version: rows[0].version,
        businessApprovedAt: rows[0].businessApprovedAt?.toISOString() ?? null,
        businessApprovedByIdentityId: rows[0].businessApprovedByIdentityId,
        businessApprovedByMembershipId: rows[0].businessApprovedByMembershipId,
        businessApprovalReason: rows[0].businessApprovalReason,
      });
      return rows[0];
    });
  }

  async catalogWorkspace(context: PlatformAuthorizationContext) {
    requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
    const [products, features, plans, versions] = await Promise.all([
      this.listProducts(context),
      db.$queryRaw<FeatureRecord[]>(Prisma.sql`
        SELECT "id","productId","key","name","description","status"::text AS "status"
        FROM "Feature" ORDER BY "key"
      `),
      db.$queryRaw<PlanRecord[]>(Prisma.sql`
        SELECT "id","productId","code","name","description","status"::text AS "status"
        FROM "Plan" ORDER BY "code"
      `),
      db.$queryRaw<PlanVersionRecord[]>(Prisma.sql`
        SELECT "id","planId","version","status"::text AS "status","effectiveFrom","effectiveTo","activatedAt",
          "billingCadence"::text AS "billingCadence","currency","baseAmountCents","includedFullUsers",
          "additionalUserRateCents","storageAllowanceGb","commercialMetadata",
          "businessApprovedAt","businessApprovedByIdentityId","businessApprovedByMembershipId","businessApprovalReason"
        FROM "PlanVersion" ORDER BY "planId","version" DESC
      `)
    ]);
    return { products, features, plans, versions };
  }

  async workspace(context: PlatformAuthorizationContext) {
    requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
    const [plans, subscriptions, overrides, activeFeatures] = await Promise.all([
      db.$queryRaw<Array<{
        planVersionId: string; planId: string; planCode: string; planName: string; version: number;
        billingCadence: BillingCadence | null; currency: string | null; baseAmountCents: number | null;
        includedFullUsers: number | null; additionalUserRateCents: number | null; storageAllowanceGb: number | null;
        includedModules: Array<{key:string; name:string; status:string}>;
      }>>(Prisma.sql`
        SELECT pv."id" AS "planVersionId",p."id" AS "planId",p."code" AS "planCode",p."name" AS "planName",
          pv."version",pv."billingCadence"::text AS "billingCadence",pv."currency",pv."baseAmountCents",
          pv."includedFullUsers",pv."additionalUserRateCents",pv."storageAllowanceGb",
          COALESCE((SELECT jsonb_agg(jsonb_build_object('key', f."key", 'name', f."name", 'status', f."status"::text) ORDER BY f."key")
            FROM "PlanFeature" pf JOIN "Feature" f ON f."id" = pf."featureId"
            WHERE pf."planVersionId" = pv."id" AND pf."enabled" = true), '[]'::jsonb) AS "includedModules"
        FROM "PlanVersion" pv INNER JOIN "Plan" p ON p."id"=pv."planId"
        WHERE pv."status"='ACTIVE' AND p."status"='ACTIVE'
        ORDER BY p."name",pv."version" DESC
      `),
      db.$queryRaw<Array<SubscriptionRecord & { customerCode:string; customerName:string; planCode:string; planName:string; planVersion:number; contractedModules: Array<{key:string; name:string; status:string}> }>>(Prisma.sql`
        SELECT s."id",s."customerAccountId",s."planVersionId",s."commercialProposalId",s."predecessorSubscriptionId",s."replacesCancelledSuccessorId",
          subscription_cancelled_successor_replaceable(s."id") AS "cancelledSuccessorReplaceable",s."status"::text AS "status",s."startsAt",s."endsAt",
          s."lockVersion",s."createdAt",s."updatedAt",s."contractBillingCadence"::text AS "contractBillingCadence",
          s."contractCurrency",s."contractBaseAmountCents",s."contractIncludedFullUsers",s."contractAdditionalUserRateCents",
          s."contractStorageAllowanceGb",s."contractTermsNote",
          ca."accountCode" AS "customerCode",ca."displayName" AS "customerName",
          p."code" AS "planCode",p."name" AS "planName",pv."version" AS "planVersion",
          COALESCE((SELECT jsonb_agg(jsonb_build_object('key', f."key", 'name', f."name", 'status', f."status"::text) ORDER BY f."key")
            FROM "PlanFeature" pf JOIN "Feature" f ON f."id" = pf."featureId"
            WHERE pf."planVersionId" = s."planVersionId" AND pf."enabled" = true), '[]'::jsonb) AS "contractedModules",
          COALESCE(s."contractBillingCadence",pv."billingCadence")::text AS "effectiveBillingCadence",
          COALESCE(s."contractCurrency",pv."currency") AS "effectiveCurrency",
          COALESCE(s."contractBaseAmountCents",pv."baseAmountCents") AS "effectiveBaseAmountCents",
          COALESCE(s."contractIncludedFullUsers",pv."includedFullUsers") AS "effectiveIncludedFullUsers",
          CASE WHEN s."commercialProposalId" IS NULL
            THEN COALESCE(s."contractAdditionalUserRateCents",pv."additionalUserRateCents")
            ELSE s."contractAdditionalUserRateCents" END AS "effectiveAdditionalUserRateCents",
          COALESCE(s."contractStorageAllowanceGb",pv."storageAllowanceGb") AS "effectiveStorageAllowanceGb"
        FROM "Subscription" s
        INNER JOIN "CustomerAccount" ca ON ca."id"=s."customerAccountId"
        INNER JOIN "PlanVersion" pv ON pv."id"=s."planVersionId"
        INNER JOIN "Plan" p ON p."id"=pv."planId"
        ORDER BY ca."displayName",s."createdAt" DESC
      `),
      db.$queryRaw<Array<{id:string;customerAccountId:string;customerCode:string;customerName:string;featureKey:string;featureName:string;decision:EntitlementOverrideDecision;effectiveFrom:Date;effectiveTo:Date|null;reason:string;createdAt:Date}>>(Prisma.sql`
        SELECT eo."id",eo."customerAccountId",ca."accountCode" AS "customerCode",ca."displayName" AS "customerName",
          f."key" AS "featureKey",f."name" AS "featureName",eo."decision"::text AS "decision",eo."effectiveFrom",eo."effectiveTo",eo."reason",eo."createdAt"
        FROM "EntitlementOverride" eo
        INNER JOIN "CustomerAccount" ca ON ca."id"=eo."customerAccountId"
        INNER JOIN "Feature" f ON f."id"=eo."featureId"
        WHERE eo."revokedAt" IS NULL
        ORDER BY ca."displayName",f."key",eo."createdAt" DESC
      `),
      db.$queryRaw<Array<{id:string;key:string;name:string;productId:string}>>(Prisma.sql`
        SELECT "id","key","name","productId" FROM "Feature"
        WHERE "status"='ACTIVE'
        ORDER BY "key"
      `)
    ]);
    return { plans, subscriptions, overrides, activeFeatures };
  }

  async createSubscription(
    context: PlatformAuthorizationContext,
    input: {
      customerAccountId: string;
      planVersionId: string;
      commercialProposalId?: string;
      predecessorSubscriptionId?: string;
      replacesCancelledSuccessorId?: string;
      startsAt: Date;
      endsAt?: Date | null;
      contractBillingCadence?: BillingCadence | null;
      contractCurrency?: string | null;
      contractBaseAmountCents?: number | null;
      contractIncludedFullUsers?: number | null;
      contractAdditionalUserRateCents?: number | null;
      contractStorageAllowanceGb?: number | null;
      contractTermsNote?: string | null;
      reason: string;
    },
  ): Promise<SubscriptionRecord> {
    requirePlatformAuthorization(context, { permission: "platform.subscription.manage" });
    validateReason(input.reason);
    validateWindow(input.startsAt, input.endsAt ?? null);
    validateContractedTerms(input);
    if (input.replacesCancelledSuccessorId && !input.predecessorSubscriptionId) {
      throw new SubscriptionValidationError("A cancelled successor replacement requires its original predecessor");
    }
    if (input.predecessorSubscriptionId && !input.commercialProposalId) {
      throw new SubscriptionValidationError("Renewal requires a newly approved proposal");
    }
    if (input.commercialProposalId && [
      input.endsAt, input.contractBillingCadence, input.contractCurrency, input.contractBaseAmountCents,
      input.contractIncludedFullUsers, input.contractAdditionalUserRateCents, input.contractStorageAllowanceGb,
      input.contractTermsNote,
    ].some(value => value != null)) {
      throw new SubscriptionValidationError("An approved proposal supplies the contract price and term");
    }

    return db.$transaction(async (tx) => {
      const eligible = await tx.$queryRaw<{ id: string; displayName: string; legalName: string }[]>(Prisma.sql`
        SELECT ca."id", ca."displayName", ca."legalName"
        FROM "CustomerAccount" ca, "PlanVersion" pv
        WHERE ca."id" = ${input.customerAccountId}::uuid
          AND ca."status" IN ('ONBOARDING', 'ACTIVE')
          AND ca."organizationId" IS NOT NULL
          AND pv."id" = ${input.planVersionId}::uuid
          AND pv."status" = 'ACTIVE'
        FOR SHARE OF ca, pv
      `);
      if (eligible.length !== 1) throw new SubscriptionValidationError("Customer must be onboarding or active, bound to a laboratory, and use an active plan version");
      if (input.predecessorSubscriptionId) {
        const predecessors = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
          SELECT "id" FROM "Subscription"
          WHERE "id" = ${input.predecessorSubscriptionId}::uuid
            AND "customerAccountId" = ${input.customerAccountId}::uuid
            AND "commercialProposalId" IS NOT NULL
            AND "status" IN ('ACTIVE', 'EXPIRED')
            AND "endsAt" = ${input.startsAt}
          FOR UPDATE
        `);
        if (predecessors.length !== 1) {
          throw new SubscriptionValidationError("Renewal must follow an eligible contract for the same customer at its term end");
        }
        const successors = await tx.$queryRaw<{ id: string; replaceable: boolean; replaced: boolean }[]>(Prisma.sql`
          SELECT s."id",subscription_cancelled_successor_replaceable(s."id") AS "replaceable",
            EXISTS(SELECT 1 FROM "Subscription" replacement WHERE replacement."replacesCancelledSuccessorId"=s."id") AS "replaced"
          FROM "Subscription" s WHERE s."predecessorSubscriptionId" = ${input.predecessorSubscriptionId}::uuid
          FOR UPDATE OF s
        `);
        if (successors.length) {
          if (!input.replacesCancelledSuccessorId) throw new SubscriptionConflictError("This contract already has a successor; review its recorded history");
          if (successors.some(s=>!s.replaceable) || !successors.some(s=>s.id===input.replacesCancelledSuccessorId&&!s.replaced)) {
            throw new SubscriptionConflictError("The selected cancelled successor cannot be replaced; refresh and review the contract history");
          }
        } else if (input.replacesCancelledSuccessorId) {
          throw new SubscriptionConflictError("No recorded cancelled successor matches this contract");
        }
      }
      const approved = input.commercialProposalId
        ? await loadApprovedSubscriptionTerms(tx, input.commercialProposalId, input.planVersionId, eligible[0], input.startsAt)
        : null;
      const terms = approved?.terms ?? input;

      const rows = await tx.$queryRaw<SubscriptionRecord[]>(Prisma.sql`
        INSERT INTO "Subscription" (
          "id", "customerAccountId", "planVersionId", "commercialProposalId", "predecessorSubscriptionId", "replacesCancelledSuccessorId", "startsAt", "endsAt",
          "contractBillingCadence", "contractCurrency", "contractBaseAmountCents",
          "contractIncludedFullUsers", "contractAdditionalUserRateCents", "contractStorageAllowanceGb", "contractTermsNote"
        )
        VALUES (
          gen_random_uuid(), ${input.customerAccountId}::uuid, ${input.planVersionId}::uuid,
          ${input.commercialProposalId ?? null}::uuid, ${input.predecessorSubscriptionId ?? null}::uuid, ${input.replacesCancelledSuccessorId ?? null}::uuid, ${input.startsAt}, ${terms.endsAt ?? null},
          ${terms.contractBillingCadence ?? null}::"BillingCadence",
          ${terms.contractCurrency?.trim().toUpperCase() || null},
          ${terms.contractBaseAmountCents ?? null},
          ${terms.contractIncludedFullUsers ?? null},
          ${terms.contractAdditionalUserRateCents ?? null},
          ${terms.contractStorageAllowanceGb ?? null},
          ${terms.contractTermsNote?.trim() || null}
        )
        ON CONFLICT ("commercialProposalId") DO NOTHING
        RETURNING "id", "customerAccountId", "planVersionId", "commercialProposalId", "predecessorSubscriptionId", "replacesCancelledSuccessorId", "status"::text AS "status",
          "startsAt", "endsAt", "lockVersion", "createdAt", "updatedAt",
          "contractBillingCadence"::text AS "contractBillingCadence", "contractCurrency", "contractBaseAmountCents",
          "contractIncludedFullUsers", "contractAdditionalUserRateCents", "contractStorageAllowanceGb", "contractTermsNote"
      `);
      if (rows.length !== 1) throw new SubscriptionConflictError("This proposal already has a subscription");
      await insertSubscriptionChange(tx, context, rows[0], null, input.reason, {
        operation: "CREATE",
        ...(approved && { approvedProposal: approved.source }),
        ...(input.predecessorSubscriptionId && { predecessorSubscriptionId: input.predecessorSubscriptionId }),
        ...(input.replacesCancelledSuccessorId && { replacesCancelledSuccessorId: input.replacesCancelledSuccessorId }),
        contractedTerms: {
          billingCadence: rows[0].contractBillingCadence,
          currency: rows[0].contractCurrency,
          baseAmountCents: rows[0].contractBaseAmountCents,
          includedFullUsers: rows[0].contractIncludedFullUsers,
          additionalUserRateCents: rows[0].contractAdditionalUserRateCents,
          storageAllowanceGb: rows[0].contractStorageAllowanceGb,
          note: rows[0].contractTermsNote,
        },
      });
      await writePlatformAudit(tx, context, "subscription.created", "Subscription", rows[0].id, input.reason, {
        customerAccountId: rows[0].customerAccountId,
        planVersionId: rows[0].planVersionId,
        ...(approved && { approvedProposal: approved.source }),
        ...(input.predecessorSubscriptionId && { predecessorSubscriptionId: input.predecessorSubscriptionId }),
        ...(input.replacesCancelledSuccessorId && { replacesCancelledSuccessorId: input.replacesCancelledSuccessorId }),
        contractedTerms: {
          billingCadence: rows[0].contractBillingCadence,
          currency: rows[0].contractCurrency,
          baseAmountCents: rows[0].contractBaseAmountCents,
          includedFullUsers: rows[0].contractIncludedFullUsers,
          additionalUserRateCents: rows[0].contractAdditionalUserRateCents,
          storageAllowanceGb: rows[0].contractStorageAllowanceGb,
          note: rows[0].contractTermsNote,
        },
      });
      return rows[0];
    });
  }

  async transitionSubscription(
    context: PlatformAuthorizationContext,
    input: {
      subscriptionId: string;
      toStatus: SubscriptionStatus;
      expectedLockVersion: number;
      reason: string;
      planVersionId?: string;
    },
  ): Promise<SubscriptionRecord> {
    requirePlatformAuthorization(context, { permission: "platform.subscription.manage" });
    validateReason(input.reason);

    return db.$transaction(async (tx) => {
      if (input.toStatus === "ACTIVE") {
        // Use the same organization-first lock as laboratory user creation.
        await tx.$queryRaw`
          SELECT o."id" FROM "Subscription" s
          JOIN "CustomerAccount" a ON a."id" = s."customerAccountId"
          JOIN "Organization" o ON o."id" = a."organizationId"
          WHERE s."id" = ${input.subscriptionId}::uuid FOR UPDATE OF o
        `;
      }
      const existingRows = await tx.$queryRaw<SubscriptionRecord[]>(Prisma.sql`
        SELECT "id", "customerAccountId", "planVersionId", "commercialProposalId", "predecessorSubscriptionId", "replacesCancelledSuccessorId", "status"::text AS "status", "startsAt", "endsAt", "lockVersion", "createdAt", "updatedAt"
        FROM "Subscription" WHERE "id" = ${input.subscriptionId}::uuid FOR UPDATE
      `);
      if (existingRows.length !== 1) throw new SubscriptionNotFoundError();
      const existing = existingRows[0];
      if (existing.lockVersion !== input.expectedLockVersion) throw new SubscriptionConflictError();
      if (!SUBSCRIPTION_TRANSITIONS[existing.status].includes(input.toStatus)) {
        throw new SubscriptionValidationError(`Subscription cannot transition from ${existing.status} to ${input.toStatus}`);
      }

      const nextPlanVersionId = input.planVersionId ?? existing.planVersionId;
      if (nextPlanVersionId !== existing.planVersionId) {
        if (existing.commercialProposalId) {
          throw new SubscriptionValidationError("A subscription linked to an approved proposal keeps its original plan version");
        }
        const activePlans = await tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`SELECT true AS "ok" FROM "PlanVersion" WHERE "id" = ${nextPlanVersionId}::uuid AND "status" = 'ACTIVE'`);
        if (activePlans.length !== 1) throw new SubscriptionValidationError("Replacement plan version must be active");
      }

      if (input.toStatus === "ACTIVE") {
        const [terms] = await tx.$queryRaw<Array<{ fullUsers: number | null }>>`
          SELECT COALESCE(s."contractIncludedFullUsers", pv."includedFullUsers") AS "fullUsers"
          FROM "Subscription" s JOIN "PlanVersion" pv ON pv."id" = ${nextPlanVersionId}::uuid
          WHERE s."id" = ${existing.id}::uuid AND s."startsAt" <= CURRENT_TIMESTAMP
            AND (s."endsAt" IS NULL OR s."endsAt" > CURRENT_TIMESTAMP)
        `;
        if (terms?.fullUsers != null && await countOccupiedSeats(tx, existing.customerAccountId, "FULL") > terms.fullUsers) {
          throw new SubscriptionValidationError("The subscription's full-user allowance is below the laboratory's occupied seats");
        }
      }

      const rows = await tx.$queryRaw<SubscriptionRecord[]>(Prisma.sql`
        UPDATE "Subscription"
        SET "status" = ${input.toStatus}::"SubscriptionStatus",
            "planVersionId" = ${nextPlanVersionId}::uuid,
            "lockVersion" = "lockVersion" + 1,
            "updatedAt" = CURRENT_TIMESTAMP
        WHERE "id" = ${existing.id}::uuid AND "lockVersion" = ${input.expectedLockVersion}
        RETURNING "id", "customerAccountId", "planVersionId", "commercialProposalId", "predecessorSubscriptionId", "replacesCancelledSuccessorId", "status"::text AS "status", "startsAt", "endsAt", "lockVersion", "createdAt", "updatedAt"
      `);
      if (rows.length !== 1) throw new SubscriptionConflictError();
      await insertSubscriptionChange(tx, context, rows[0], existing, input.reason, { operation: "TRANSITION" });
      await writePlatformAudit(tx, context, "subscription.changed", "Subscription", rows[0].id, input.reason, {
        fromStatus: existing.status,
        toStatus: rows[0].status,
        fromPlanVersionId: existing.planVersionId,
        toPlanVersionId: rows[0].planVersionId,
      });
      return rows[0];
    });
  }

  async createEntitlementOverride(
    context: PlatformAuthorizationContext,
    input: {
      customerAccountId: string;
      featureId: string;
      decision: EntitlementOverrideDecision;
      effectiveFrom: Date;
      effectiveTo?: Date | null;
      reason: string;
    },
  ): Promise<{ id: string }> {
    requirePlatformAuthorization(context, { permission: "platform.entitlement.manage" });
    validateReason(input.reason);
    validateWindow(input.effectiveFrom, input.effectiveTo ?? null);

    return db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        INSERT INTO "EntitlementOverride" (
          "id", "customerAccountId", "featureId", "decision", "effectiveFrom", "effectiveTo",
          "reason", "createdByIdentityId", "createdByMembershipId"
        )
        SELECT gen_random_uuid(), ca."id", f."id", ${input.decision}::"EntitlementOverrideDecision",
          ${input.effectiveFrom}, ${input.effectiveTo ?? null}, ${input.reason.trim()},
          ${context.platformIdentityId}::uuid, ${context.platformMembershipId}::uuid
        FROM "CustomerAccount" ca, "Feature" f
        WHERE ca."id" = ${input.customerAccountId}::uuid AND ca."status" = 'ACTIVE'
          AND f."id" = ${input.featureId}::uuid AND f."status" = 'ACTIVE'
        RETURNING "id"
      `);
      if (rows.length !== 1) throw new SubscriptionValidationError("Entitlement override requires an active customer and active feature");
      await writePlatformAudit(tx, context, "entitlement.override.created", "EntitlementOverride", rows[0].id, input.reason, {
        customerAccountId: input.customerAccountId,
        featureId: input.featureId,
        decision: input.decision,
      });
      return rows[0];
    });
  }

  async revokeEntitlementOverride(
    context: PlatformAuthorizationContext,
    input: { overrideId: string; reason: string },
  ): Promise<void> {
    requirePlatformAuthorization(context, { permission: "platform.entitlement.manage" });
    validateReason(input.reason);

    await db.$transaction(async (tx) => {
      const changed = await tx.$executeRaw(Prisma.sql`
        UPDATE "EntitlementOverride"
        SET "revokedAt" = CURRENT_TIMESTAMP,
            "revokedByIdentityId" = ${context.platformIdentityId}::uuid,
            "revocationReason" = ${input.reason.trim()}
        WHERE "id" = ${input.overrideId}::uuid AND "revokedAt" IS NULL
      `);
      if (changed !== 1) throw new SubscriptionValidationError("Active entitlement override not found");
      await writePlatformAudit(tx, context, "entitlement.override.revoked", "EntitlementOverride", input.overrideId, input.reason, {});
    });
  }
}

export async function resolveCustomerEntitlement(
  organizationId: string,
  featureKey: string,
  at = new Date(),
): Promise<EntitlementResolution> {
  const result = await readCustomerModuleEntitlements(db, { organizationId }, at, featureKey);
  const entitlement = result?.modules[0];

  return {
    organizationId,
    featureKey,
    entitled: entitlement?.entitled ?? false,
    source: entitlement?.source ?? "NONE",
    customerAccountId: result?.customerAccountId ?? null,
    subscriptionId: entitlement?.subscriptionId ?? null,
    planVersionId: entitlement?.planVersionId ?? null,
  };
}

export async function requireTenantFeatureEntitlement(
  organizationId: string,
  featureKey: string,
  at = new Date(),
): Promise<EntitlementResolution> {
  const resolution = await resolveCustomerEntitlement(organizationId, featureKey, at);
  if (!resolution.entitled) throw new FeatureNotEntitledError(featureKey);
  return resolution;
}

async function requireActiveOrDraftProduct(tx: Prisma.TransactionClient, productId: string): Promise<void> {
  const rows = await tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`SELECT true AS "ok" FROM "Product" WHERE "id" = ${productId}::uuid AND "status" <> 'RETIRED'`);
  if (rows.length !== 1) throw new SubscriptionValidationError("Product is not available");
}

async function insertSubscriptionChange(
  tx: Prisma.TransactionClient,
  context: PlatformAuthorizationContext,
  next: SubscriptionRecord,
  previous: SubscriptionRecord | null,
  reason: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO "SubscriptionChange" (
      "id", "subscriptionId", "fromStatus", "toStatus", "fromPlanVersionId", "toPlanVersionId",
      "actorIdentityId", "actorMembershipId", "reason", "metadata"
    ) VALUES (
      gen_random_uuid(), ${next.id}::uuid, ${previous?.status ?? null}::"SubscriptionStatus",
      ${next.status}::"SubscriptionStatus", ${previous?.planVersionId ?? null}::uuid, ${next.planVersionId}::uuid,
      ${context.platformIdentityId}::uuid, ${context.platformMembershipId}::uuid,
      ${reason.trim()}, ${JSON.stringify(metadata)}::jsonb
    )
  `);
}

const receivablesExportLimit = 10_000;

async function readReceivablesAging(
  tx: Prisma.TransactionClient,
  customerAccountId?: string,
  exportFilter?: { search: string },
) {
  const [{ asOf }] = await tx.$queryRaw<{ asOf: Date }[]>`SELECT CURRENT_TIMESTAMP AS "asOf"`;
  const rows = await tx.$queryRaw<ReceivablesAgingRow[]>(Prisma.sql`
      WITH balances AS (
        SELECT i."customerAccountId",i."currency",ca."displayName",ca."accountCode",
          commercial_invoice_remaining(i."id") AS remaining,
          ${invoiceAgeInUtcDays} AS days
        FROM "CommercialInvoice" i JOIN "CustomerAccount" ca ON ca."id"=i."customerAccountId"
        WHERE i."status"='ISSUED'
          ${customerAccountId ? Prisma.sql`AND i."customerAccountId"=${customerAccountId}::uuid` : Prisma.empty}
          ${exportFilter?.search ? Prisma.sql`
            AND strpos(lower(concat(ca."displayName", ' ', ca."accountCode", ' ', i."currency")), lower(${exportFilter.search})) > 0
          ` : Prisma.empty}
      )
      SELECT "customerAccountId","displayName" AS "customerName","accountCode" AS "customerCode","currency",
        COALESCE(SUM(remaining) FILTER (WHERE days<=0),0)::text AS "currentCents",
        COALESCE(SUM(remaining) FILTER (WHERE days BETWEEN 1 AND 30),0)::text AS "days1to30Cents",
        COALESCE(SUM(remaining) FILTER (WHERE days BETWEEN 31 AND 60),0)::text AS "days31to60Cents",
        COALESCE(SUM(remaining) FILTER (WHERE days BETWEEN 61 AND 90),0)::text AS "days61to90Cents",
        COALESCE(SUM(remaining) FILTER (WHERE days BETWEEN 91 AND 120),0)::text AS "days91to120Cents",
        COALESCE(SUM(remaining) FILTER (WHERE days>120),0)::text AS "over120Cents",
        COALESCE(SUM(remaining) FILTER (WHERE days>90),0)::text AS "over90Cents",
        SUM(remaining)::text AS "totalCents",COUNT(*)::text AS "invoiceCount"
      FROM balances
      WHERE remaining>0 GROUP BY "customerAccountId","displayName","accountCode","currency"
      ORDER BY "displayName","customerAccountId","currency"
      ${exportFilter ? Prisma.sql`LIMIT ${receivablesExportLimit + 1}` : Prisma.empty}
    `);
  return { rows, asOf: asOf.toISOString() };
}

export async function writePlatformAudit(
  tx: Prisma.TransactionClient,
  context: PlatformAuthorizationContext,
  action: string,
  entityType: string,
  entityId: string,
  reason: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO "PlatformAuditEvent" (
      "id", "actorIdentityId", "actorMembershipId", "action", "entityType", "entityId", "reason", "metadata"
    ) VALUES (
      gen_random_uuid(), ${context.platformIdentityId}::uuid, ${context.platformMembershipId}::uuid,
      ${action}, ${entityType}, ${entityId}::uuid, ${reason.trim()}, ${JSON.stringify(metadata)}::jsonb
    )
  `);
}

function validateCode(value: string, label: string): void {
  if (!value.trim() || value.length > 120 || !/^[A-Za-z0-9._-]+$/.test(value)) {
    throw new SubscriptionValidationError(`${label} is required and may contain letters, numbers, dot, underscore, and hyphen`);
  }
}

function validateText(value: string, label: string, max: number): void {
  if (!value.trim() || value.length > max) throw new SubscriptionValidationError(`${label} is required and must be ${max} characters or fewer`);
}

function validateReason(reason: string): void {
  if (!reason.trim() || reason.length > 1000) throw new SubscriptionValidationError("A reason between 1 and 1000 characters is required");
}

function validateWindow(from: Date | null, to: Date | null): void {
  if (from && to && to <= from) throw new SubscriptionValidationError("Effective end must be after effective start");
}

export class SubscriptionValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SubscriptionValidationError";
  }
}

export class SubscriptionNotFoundError extends Error {
  constructor() {
    super("Subscription not found");
    this.name = "SubscriptionNotFoundError";
  }
}

export class SubscriptionConflictError extends Error {
  constructor(message = "Subscription changed since it was loaded") {
    super(message);
    this.name = "SubscriptionConflictError";
  }
}

export class FeatureNotEntitledError extends Error {
  constructor(public readonly featureKey: string) {
    super(`Feature is not entitled: ${featureKey}`);
    this.name = "FeatureNotEntitledError";
  }
}
async function lockEnabledPlanFeatures(tx: Prisma.TransactionClient, planVersionId: string) {
  return tx.$queryRaw<{ key: string; active: boolean }[]>(Prisma.sql`
    SELECT f."key", f."status" = 'ACTIVE' AND f."productId" = p."productId" AS "active"
    FROM "PlanFeature" pf JOIN "Feature" f ON f."id" = pf."featureId"
    JOIN "PlanVersion" pv ON pv."id" = pf."planVersionId" JOIN "Plan" p ON p."id" = pv."planId"
    WHERE pf."planVersionId" = ${planVersionId}::uuid AND pf."enabled"
    FOR SHARE OF f
  `);
}

const approvedProposalPricing = z.object({
  quote: z.object({
    priceVersion: z.string().min(1),
    annualPrepay: z.boolean(),
    users: z.number().int().min(1).max(500),
    modules: z.array(z.enum(TRACE_QMS_OPTIONAL_MODULES)),
    setupCents: z.number().int().nonnegative().nullable(),
  }),
  discountedMonthlyCents: z.number().int().nonnegative(),
  annualRecurringCents: z.number().int().nonnegative(),
});

async function loadApprovedSubscriptionTerms(
  tx: Prisma.TransactionClient,
  proposalId: string,
  planVersionId: string,
  customer: { id: string; displayName: string; legalName: string },
  startsAt: Date,
) {
  const names = [customer.displayName, customer.legalName].map(name => name.trim().toLowerCase());
  const [proposal] = await tx.$queryRaw<{ revision: number; priceVersion: string; calculationSnapshot: unknown }[]>(Prisma.sql`
    SELECT p."revision", p."priceVersion", p."calculationSnapshot"
    FROM "TraceQmsCommercialProposal" p
    WHERE p."id" = ${proposalId}::uuid AND p."status" = 'APPROVED'
      AND lower(btrim(p."customerName")) = ANY(${names}::text[])
      AND NOT EXISTS (
        SELECT 1 FROM "CustomerAccount" other
        WHERE other."id" <> ${customer.id}::uuid AND other."organizationId" IS NOT NULL
          AND other."status" IN ('ONBOARDING', 'ACTIVE')
          AND lower(btrim(p."customerName")) IN (lower(btrim(other."displayName")), lower(btrim(other."legalName")))
      )
      AND EXISTS (
        SELECT 1 FROM "TraceQmsCommercialProposalEvent" e
        WHERE e."proposalId" = p."id" AND e."revision" = p."revision"
          AND e."action" = 'APPROVE' AND e."toStatus" = 'APPROVED'
      )
    FOR SHARE OF p
  `);
  if (!proposal) throw new SubscriptionValidationError("Select an approved proposal that uniquely matches the selected customer");

  const parsed = approvedProposalPricing.safeParse(proposal.calculationSnapshot);
  if (!parsed.success || parsed.data.quote.priceVersion !== proposal.priceVersion) {
    throw new SubscriptionValidationError("The approved proposal does not contain valid pricing terms");
  }
  const { quote, discountedMonthlyCents, annualRecurringCents } = parsed.data;
  const baseAmount = quote.annualPrepay ? annualRecurringCents : discountedMonthlyCents;
  if (baseAmount > 2_147_483_647) throw new SubscriptionValidationError("The approved proposal price exceeds the subscription limit");
  const moduleKeys = new Set(["document_control", ...quote.modules]);
  const features = await lockEnabledPlanFeatures(tx, planVersionId);
  if (moduleKeys.size !== quote.modules.length + 1 || features.length !== moduleKeys.size ||
      !features.every(({ key, active }) => active && moduleKeys.has(key))) {
    throw new SubscriptionValidationError("The selected plan's active features must match the approved proposal modules");
  }

  const endsAt = new Date(startsAt);
  endsAt.setUTCFullYear(startsAt.getUTCFullYear() + 1);
  if (endsAt.getUTCMonth() !== startsAt.getUTCMonth()) endsAt.setUTCDate(0);
  return {
    source: { proposalId, revision: proposal.revision, priceVersion: proposal.priceVersion, setupCents: quote.setupCents },
    terms: {
      endsAt,
      contractBillingCadence: quote.annualPrepay ? "ANNUAL" : "MONTHLY",
      contractCurrency: "USD",
      contractBaseAmountCents: baseAmount,
      contractIncludedFullUsers: quote.users,
      contractAdditionalUserRateCents: null,
      contractStorageAllowanceGb: null,
      contractTermsNote: null,
    } as const,
  };
}

function governedDraftTerms(input: TraceQmsDraftPricing) {
  try {
    return traceQmsDraftTerms(input);
  } catch (error) {
    if (error instanceof RangeError) throw new SubscriptionValidationError(error.message);
    throw error;
  }
}

function validateCommercialTerms(input: {
  billingCadence: BillingCadence;
  currency: string;
  baseAmountCents: number;
  includedFullUsers: number;
  additionalUserRateCents?: number | null;
  storageAllowanceGb?: number | null;
}): void {
  if (!/^[A-Z]{3}$/.test(input.currency.trim().toUpperCase())) throw new SubscriptionValidationError("Currency must be a 3-letter ISO code");
  for (const [label, value] of [
    ["Base amount", input.baseAmountCents],
    ["Included full users", input.includedFullUsers],
    ["Additional user rate", input.additionalUserRateCents ?? 0],
    ["Storage allowance", input.storageAllowanceGb ?? 0],
  ] as const) {
    if (!Number.isInteger(value) || value < 0) throw new SubscriptionValidationError(`${label} must be a non-negative integer`);
  }
}

function validateContractedTerms(input: {
  contractBillingCadence?: BillingCadence | null;
  contractCurrency?: string | null;
  contractBaseAmountCents?: number | null;
  contractIncludedFullUsers?: number | null;
  contractAdditionalUserRateCents?: number | null;
  contractStorageAllowanceGb?: number | null;
  contractTermsNote?: string | null;
}): void {
  if (input.contractCurrency != null && !/^[A-Z]{3}$/.test(input.contractCurrency.trim().toUpperCase())) {
    throw new SubscriptionValidationError("Contract currency must be a 3-letter ISO code");
  }
  for (const [label, value] of [
    ["Contract base amount", input.contractBaseAmountCents],
    ["Contract included full users", input.contractIncludedFullUsers],
    ["Contract additional user rate", input.contractAdditionalUserRateCents],
    ["Contract storage allowance", input.contractStorageAllowanceGb],
  ] as const) {
    if (value != null && (!Number.isInteger(value) || value < 0)) {
      throw new SubscriptionValidationError(`${label} must be a non-negative integer`);
    }
  }
  if (input.contractTermsNote != null && input.contractTermsNote.trim().length > 1000) {
    throw new SubscriptionValidationError("Contract terms note must be 1000 characters or fewer");
  }
}
