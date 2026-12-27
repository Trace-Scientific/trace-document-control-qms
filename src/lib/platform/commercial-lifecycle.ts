import { Prisma } from "@prisma/client";
import { z } from "zod";

export const lifecycleInput = z.object({
  horizon: z.enum(["30", "60", "90"]).default("90"),
  view: z.enum(["attention", "renewal", "all"]).default("attention"),
  customerAccountId: z.string().uuid().optional(),
  page: z.string().regex(/^[1-9]\d{0,2}$/).transform(Number).pipe(z.number().max(200)).default(1),
  format: z.literal("csv").optional(),
}).strict();
export type LifecycleInput = z.infer<typeof lifecycleInput>;
export class LifecyclePortfolioTooLarge extends Error {}
export class LifecycleCustomerNotFound extends Error {}

type AccountSnapshot = {
  customerAccountId: string; accountCode: string; displayName: string; accountStatus: string;
  organizationLinked: boolean; organizationActive: boolean; renewalAt: Date | null;
  currentCount: number; pendingCount: number; pendingDue: number; scheduledCount: number;
  contractId: string | null; contractStatus: string | null; planName: string | null;
  approvedContract: boolean; endsAt: Date | null; startsAt: Date | null;
  currency: string | null; cadence: string | null; baseCents: number | null; baseSeats: number | null;
  successorId: string | null; successorStatus: string | null; successorReplaceable: boolean;
  primaryContact: boolean; occupiedFullSeats: number | null;
  sandboxCustomerMaps: number; issuedInvoices: number; sandboxMappedInvoices: number; exportReviewJobs: number;
};

export function classifyLifecycle(row: AccountSnapshot, now: Date, horizon: number) {
  const deadline = now.getTime() + horizon * 86400000;
  const ambiguous = row.currentCount > 1;
  const due = !ambiguous && !!row.endsAt && row.endsAt.getTime() <= deadline;
  const reminderDue = !!row.renewalAt && row.renewalAt.getTime() <= deadline;
  const ended = due && row.endsAt!.getTime() <= now.getTime();
  let renewalAction = "Not due";
  if (ambiguous) renewalAction = "Overlapping current contracts — review";
  else if (due) {
    if (row.accountStatus !== "ACTIVE" || !row.organizationActive || row.contractStatus === "SUSPENDED")
      renewalAction = "Account or contract on hold";
    else if (row.successorStatus === "PENDING") renewalAction = "Pending successor — review activation";
    else if (row.successorStatus === "ACTIVE") renewalAction = "Successor active";
    else if (row.successorStatus === "CANCELLED" && row.successorReplaceable && row.approvedContract)
      renewalAction = "Prepare approved replacement";
    else if (row.successorStatus) renewalAction = "Successor history — manual review";
    else if (row.approvedContract && ["ACTIVE", "EXPIRED"].includes(row.contractStatus ?? ""))
      renewalAction = "Prepare approved renewal";
    else renewalAction = "Review contract manually";
  } else if (reminderDue) renewalAction = "Review account renewal reminder";
  const flags: string[] = [];
  if (row.accountStatus !== "ACTIVE") flags.push("Account " + row.accountStatus.toLowerCase());
  if (!row.organizationActive) flags.push(row.organizationLinked ? "Organization inactive" : "Organization not linked");
  if (ambiguous) flags.push("Overlapping current contracts");
  else if (row.currentCount === 0) flags.push(ended ? "Term ended" : "No current contract");
  else if (row.contractStatus === "SUSPENDED") flags.push("Contract suspended");
  if (row.pendingDue) flags.push("Pending contract start reached");
  else if (row.pendingCount) flags.push("Pending contract");
  if (due) flags.push(ended ? "Renewal term ended" : "Term ends within horizon");
  if (reminderDue) flags.push("Account renewal reminder reached or approaching");
  if (!row.primaryContact) flags.push("No primary billing contact");
  if (row.exportReviewJobs) flags.push("Sandbox export follow-up");
  // No entitlement or renewal decision is inferred from baseline seats or an accounting map.
  return { ...row,
    ...(ambiguous ? { contractId: null, contractStatus: null, planName: null, approvedContract: false,
      startsAt: null, endsAt: null, currency: null, cadence: null, baseCents: null, baseSeats: null,
      successorId: null, successorStatus: null, successorReplaceable: false } : {}),
    due, reminderDue, ended, renewalAction, flags,
  };
}

export async function readCommercialLifecycle(tx: Prisma.TransactionClient, input: LifecycleInput) {
  const [clock] = await tx.$queryRaw<{ now: Date }[]>`SELECT CURRENT_TIMESTAMP AS "now"`;
  const now = clock.now;
  const rows = await tx.$queryRaw<AccountSnapshot[]>(Prisma.sql`
    SELECT a."id" AS "customerAccountId",a."accountCode",a."displayName",a."status"::text AS "accountStatus",
      a."organizationId" IS NOT NULL AS "organizationLinked",COALESCE(o."active",false) AS "organizationActive",a."renewalAt",
      COALESCE(c."currentCount",0)::int AS "currentCount",p."pendingCount",p."pendingDue",p."scheduledCount",
      c."id" AS "contractId",c."status"::text AS "contractStatus",plan."name" AS "planName",
      c."commercialProposalId" IS NOT NULL AS "approvedContract",c."endsAt",c."startsAt",
      COALESCE(c."contractCurrency",pv."currency") AS "currency",
      COALESCE(c."contractBillingCadence",pv."billingCadence")::text AS "cadence",
      COALESCE(c."contractBaseAmountCents",pv."baseAmountCents") AS "baseCents",
      COALESCE(c."contractIncludedFullUsers",pv."includedFullUsers") AS "baseSeats",
      successor."id" AS "successorId",successor."status"::text AS "successorStatus",
      COALESCE(successor."replaceable",false) AS "successorReplaceable",
      EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(b."contacts",'[]'::jsonb)) x WHERE x->>'purpose'='PRIMARY') AS "primaryContact",
      CASE WHEN a."organizationId" IS NOT NULL THEN (
        SELECT count(*)::int FROM "User" u WHERE u."organizationId"=a."organizationId"
          AND u."status" IN ('ACTIVE','PENDING','LOCKED') AND COALESCE(u."commercialLicenseClass",'FULL')='FULL'
      ) END AS "occupiedFullSeats",
      (SELECT count(*)::int FROM "CommercialAccountingCustomerMap" m JOIN "CommercialAccountingConnection" q
        ON q."id"=m."connectionId" WHERE m."customerAccountId"=a."id" AND q."environment"='SANDBOX') AS "sandboxCustomerMaps",
      i."issuedInvoices",i."sandboxMappedInvoices",
      (SELECT count(*)::int FROM "CommercialAccountingSyncJob" j JOIN "CommercialAccountingConnection" q ON q."id"=j."connectionId"
        WHERE q."environment"='SANDBOX' AND (j."status" IN ('FAILED','REVIEW_REQUIRED')
          OR (j."status"='PROCESSING' AND j."leaseExpiresAt"<=${now}))
          AND ((j."operation"='CUSTOMER_EXPORT' AND j."sourceKey"=a."id"::text)
            OR (j."operation"='INVOICE_EXPORT' AND EXISTS(SELECT 1 FROM "CommercialInvoice" inv
              WHERE inv."customerAccountId"=a."id" AND inv."id"::text=j."sourceKey")))) AS "exportReviewJobs"
    FROM "CustomerAccount" a
    LEFT JOIN "Organization" o ON o."id"=a."organizationId"
    LEFT JOIN "ClientBillingContacts" b ON b."customerAccountId"=a."id"
    LEFT JOIN LATERAL (
      SELECT s.*,count(*) FILTER (WHERE s."status" IN ('ACTIVE','SUSPENDED')
        AND (s."endsAt" IS NULL OR s."endsAt">${now})) OVER () AS "currentCount"
      FROM "Subscription" s WHERE s."customerAccountId"=a."id" AND s."startsAt"<=${now}
        AND (s."status" IN ('ACTIVE','SUSPENDED') OR (s."status"='EXPIRED' AND s."endsAt"<=${now}))
      ORDER BY (s."status" IN ('ACTIVE','SUSPENDED') AND (s."endsAt" IS NULL OR s."endsAt">${now})) DESC,
        s."endsAt" DESC NULLS FIRST,s."startsAt" DESC,s."id" LIMIT 1
    ) c ON true
    LEFT JOIN "PlanVersion" pv ON pv."id"=c."planVersionId"
    LEFT JOIN "Plan" plan ON plan."id"=pv."planId"
    LEFT JOIN LATERAL (
      SELECT s."id",s."status",s."status"='CANCELLED' AND NOT EXISTS(
        SELECT 1 FROM "Subscription" old WHERE old."predecessorSubscriptionId"=c."id"
          AND NOT subscription_cancelled_successor_replaceable(old."id")) AS "replaceable"
      FROM "Subscription" s WHERE s."predecessorSubscriptionId"=c."id"
        AND NOT EXISTS(SELECT 1 FROM "Subscription" r WHERE r."replacesCancelledSuccessorId"=s."id")
      ORDER BY s."createdAt" DESC,s."id" LIMIT 1
    ) successor ON true
    CROSS JOIN LATERAL (
      SELECT count(*) FILTER (WHERE s."status"='PENDING')::int AS "pendingCount",
        count(*) FILTER (WHERE s."status"='PENDING' AND s."startsAt"<=${now})::int AS "pendingDue",
        count(*) FILTER (WHERE s."status"='ACTIVE' AND s."startsAt">${now})::int AS "scheduledCount"
      FROM "Subscription" s WHERE s."customerAccountId"=a."id"
    ) p
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS "issuedInvoices",count(*) FILTER (WHERE EXISTS(
        SELECT 1 FROM "CommercialAccountingInvoiceMap" m JOIN "CommercialAccountingConnection" q ON q."id"=m."connectionId"
        WHERE m."invoiceId"=inv."id" AND q."environment"='SANDBOX'))::int AS "sandboxMappedInvoices"
      FROM "CommercialInvoice" inv WHERE inv."customerAccountId"=a."id" AND inv."status"='ISSUED'
    ) i
    WHERE ${input.customerAccountId ? Prisma.sql`a."id"=${input.customerAccountId}::uuid` : Prisma.sql`a."status" IN ('ACTIVE','ONBOARDING','SUSPENDED')`}
    ORDER BY a."displayName",a."id" LIMIT 10001
  `);
  if (input.customerAccountId && rows.length === 0) throw new LifecycleCustomerNotFound();
  if (rows.length > 10000) throw new LifecyclePortfolioTooLarge();
  const all = rows.map(row => classifyLifecycle(row, now, Number(input.horizon)));
  const matched = all.filter(row => input.view === "all" || (input.view === "renewal"
    ? row.due || row.reminderDue || row.currentCount > 1 : row.flags.length > 0));
  matched.sort((a,b) => Number(b.ended)-Number(a.ended) || Number(b.pendingDue>0)-Number(a.pendingDue>0)
    || (a.endsAt?.getTime() ?? Infinity)-(b.endsAt?.getTime() ?? Infinity) || a.accountCode.localeCompare(b.accountCode));
  // Keep all currencies separate. Only unique active current terms with supported cadence contribute.
  const values = new Map<string, bigint>();
  let excluded = 0;
  for (const row of all.filter(row => row.due && !row.ended && row.accountStatus === "ACTIVE" && row.organizationActive && row.contractStatus === "ACTIVE")) {
    if (!row.currency || row.baseCents === null || !["MONTHLY","ANNUAL"].includes(row.cadence ?? "")) { excluded++; continue; }
    values.set(row.currency,(values.get(row.currency) ?? 0n) + BigInt(row.baseCents) * (row.cadence === "MONTHLY" ? 12n : 1n));
  }
  const total = matched.length;
  const pageSize = 50;
  return { asOf: now.toISOString(), horizon: Number(input.horizon), view: input.view, total, page: input.page, pageSize,
    accounts: all.length, attention: all.filter(row=>row.flags.length).length,
    renewal: all.filter(row=>row.due || row.reminderDue || row.currentCount > 1).length,
    expiringAnnualBase: Array.from(values, ([currency,cents])=>({currency,cents:cents.toString()})), excluded,
    rows: input.format ? matched : matched.slice((input.page-1)*pageSize,input.page*pageSize),
  };
}
export type CommercialLifecycleReport = Awaited<ReturnType<typeof readCommercialLifecycle>>;

export function lifecycleCsvRows(report: CommercialLifecycleReport) {
  return [["Snapshot UTC","Horizon days","View","Customer code","Customer name","Account status","Linked organization active",
    "Current contracts","Pending contracts","Pending starts reached","Scheduled active contracts","Contract ID","Contract status","Plan","Term end UTC",
    "Account renewal reminder UTC","Successor ID","Successor status","Renewal follow-up","Currency","Cadence","Base cents",
    "Contract baseline full seats","Occupied full seats","Primary billing contact recorded","Sandbox customer mappings",
    "Currently issued invoices","Issued invoices with any sandbox map","Sandbox customer/invoice export review jobs","Follow-up flags"],
    ...report.rows.map(r=>[report.asOf,report.horizon,report.view,r.accountCode,r.displayName,r.accountStatus,r.organizationActive,
      r.currentCount,r.pendingCount,r.pendingDue,r.scheduledCount,r.contractId,r.contractStatus,r.planName,r.endsAt,r.renewalAt,
      r.successorId,r.successorStatus,r.renewalAction,r.currency,r.cadence,r.baseCents,r.baseSeats,r.occupiedFullSeats,r.primaryContact,
      r.sandboxCustomerMaps,r.issuedInvoices,r.sandboxMappedInvoices,r.exportReviewJobs,r.flags.join("; ")])];
}
