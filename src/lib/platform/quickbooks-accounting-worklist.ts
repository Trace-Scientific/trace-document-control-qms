import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { LocalReconciliationNotFound } from "./quickbooks-local-reconciliation";
import { SubscriptionValidationError } from "./subscriptions";

export const accountingWorklistInput = z.object({
  connectionId: z.string().uuid(), customerAccountId: z.string().uuid().optional(),
  kind: z.enum(["all", "statements", "customer-exports"]).default("all"),
  view: z.enum(["attention", "overdue", "plans", "all"]).default("attention"),
  page: z.coerce.number().int().min(1).max(200).default(1), format: z.literal("csv").optional(),
}).strict();
type Input = z.infer<typeof accountingWorklistInput>;
type Raw = {
  kind: "STATEMENT_EXCEPTION" | "CUSTOMER_EXPORT", customerAccountId: string; customerCode: string;
  comparisonId: string | null; ordinal: number | null; sourceLabel: string | null; jobId: string | null;
  invoiceId: string | null; invoiceNumber: string | null; flags: string[]; reviewId: string | null;
  state: string; observedAt: Date; dueAt: Date | null; overdue: boolean;
};

export async function readAccountingWorklist(tx: Prisma.TransactionClient, context: PlatformAuthorizationContext, input: Input) {
  requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
  const c = input.connectionId;
  const eligible = await tx.$queryRaw<{id:string}[]>(Prisma.sql`
    SELECT "id" FROM "CommercialAccountingConnection" WHERE "id"=${c}::uuid
      AND "provider"='QUICKBOOKS_ONLINE' AND "environment"='SANDBOX'
      ${input.customerAccountId ? Prisma.sql`AND EXISTS (SELECT 1 FROM "CustomerAccount" WHERE "id"=${input.customerAccountId}::uuid)` : Prisma.empty}`);
  if (!eligible.length) throw new LocalReconciliationNotFound("Sandbox accounting scope unavailable");
  const statementScope = input.customerAccountId ? Prisma.sql`AND s."customerAccountId"=${input.customerAccountId}::uuid` : Prisma.empty;
  const jobScope = input.customerAccountId ? Prisma.sql`AND a."id"=${input.customerAccountId}::uuid` : Prisma.empty;
  const rows = await tx.$queryRaw<Raw[]>(Prisma.sql`
    WITH exceptions AS (
      SELECT 'STATEMENT_EXCEPTION' AS kind,s."customerAccountId",a."accountCode" AS "customerCode",s."id" AS "comparisonId",
        (r.item->>'ordinal')::integer AS ordinal,s."sourceLabel",NULL::uuid AS "jobId",
        (r.item->>'invoiceId')::uuid AS "invoiceId",r.item->>'invoiceNumber' AS "invoiceNumber",r.item->'flags' AS flags,rv."id" AS "reviewId",
        CASE rv."action" WHEN 'OBSERVE' THEN 'OBSERVED' WHEN 'FOLLOW_UP' THEN 'FOLLOW_UP'
          WHEN 'PROPOSE_PLAN' THEN 'PLAN_PROPOSED' WHEN 'APPROVE_PLAN' THEN 'PLAN_APPROVED'
          WHEN 'RETURN_PLAN' THEN 'PLAN_RETURNED' WHEN 'WITHDRAW_PLAN' THEN 'PLAN_WITHDRAWN' ELSE 'OPEN' END AS state,
        s."recordedAt" AS "observedAt",rv."dueAt",COALESCE(rv."dueAt"<=CURRENT_TIMESTAMP,false) AS overdue
      FROM "CommercialAccountingStatementComparison" s JOIN "CustomerAccount" a ON a."id"=s."customerAccountId"
      CROSS JOIN LATERAL jsonb_array_elements(s."result"->'rows') r(item)
      LEFT JOIN LATERAL (
        SELECT "id","action","dueAt" FROM "CommercialAccountingStatementReview"
        WHERE "comparisonId"=s."id" AND "rowOrdinal"=(r.item->>'ordinal')::integer ORDER BY "sequence" DESC LIMIT 1
      ) rv ON true
      WHERE s."connectionId"=${c}::uuid AND jsonb_array_length(r.item->'flags')>0
        ${statementScope} ${input.kind==="customer-exports" ? Prisma.sql`AND false` : Prisma.empty}
      UNION ALL
      SELECT 'CUSTOMER_EXPORT',a."id",a."accountCode",NULL::uuid,NULL::integer,NULL::text,j."id",
        NULL::uuid,NULL::text,
        to_jsonb(array_remove(ARRAY[
          CASE WHEN j."status" IN ('FAILED','REVIEW_REQUIRED') THEN 'CUSTOMER_EXPORT_NEEDS_REVIEW' END,
          CASE WHEN j."status"='PROCESSING' AND j."leaseExpiresAt"<=CURRENT_TIMESTAMP THEN 'CUSTOMER_EXPORT_LEASE_EXPIRED' END,
          CASE WHEN j."status"='SUCCEEDED' AND m."customerAccountId" IS NULL THEN 'CUSTOMER_EXPORT_SUCCESS_WITHOUT_MAPPING' END
        ],NULL)),NULL::uuid,j."status",j."updatedAt",
        CASE WHEN j."status"='PROCESSING' THEN j."leaseExpiresAt" END,
        COALESCE(j."status"='PROCESSING' AND j."leaseExpiresAt"<=CURRENT_TIMESTAMP,false)
      FROM "CommercialAccountingSyncJob" j JOIN "CustomerAccount" a ON a."id"::text=j."sourceKey"
      LEFT JOIN "CommercialAccountingCustomerMap" m ON m."connectionId"=j."connectionId" AND m."customerAccountId"=a."id"
      WHERE j."connectionId"=${c}::uuid AND j."operation"='CUSTOMER_EXPORT'
        AND (j."status" IN ('FAILED','REVIEW_REQUIRED') OR (j."status"='PROCESSING' AND j."leaseExpiresAt"<=CURRENT_TIMESTAMP)
          OR (j."status"='SUCCEEDED' AND m."customerAccountId" IS NULL))
        ${jobScope} ${input.kind==="statements" ? Prisma.sql`AND false` : Prisma.empty}
    )
    SELECT * FROM exceptions
    WHERE ${input.view==="attention" ? Prisma.sql`state<>'OBSERVED'` :
      input.view==="overdue" ? Prisma.sql`overdue` : input.view==="plans" ? Prisma.sql`state='PLAN_PROPOSED'` : Prisma.sql`true`}
    ORDER BY overdue DESC,CASE WHEN state='PLAN_PROPOSED' THEN 0 ELSE 1 END,"observedAt" DESC,
      "comparisonId" NULLS LAST,ordinal NULLS LAST,"jobId" NULLS LAST LIMIT 10001`);
  if (rows.length>10000) throw new SubscriptionValidationError("More than 10,000 matching exceptions; narrow by customer, kind or view.");
  const [{asOf}] = await tx.$queryRaw<{asOf:Date}[]>`SELECT CURRENT_TIMESTAMP AS "asOf"`;
  return { asOf:asOf.toISOString(), providerVerified:false as const, connectionId:c, view:input.view, kind:input.kind,
    total:rows.length, overdue:rows.filter(r=>r.overdue).length, pendingPlans:rows.filter(r=>r.state==="PLAN_PROPOSED").length,
    statementExceptions:rows.filter(r=>r.kind==="STATEMENT_EXCEPTION").length, customerExportExceptions:rows.filter(r=>r.kind==="CUSTOMER_EXPORT").length,
    page:input.page,pageSize:50,rows:input.format?rows:rows.slice((input.page-1)*50,input.page*50) };
}
export type AccountingWorklist = Awaited<ReturnType<typeof readAccountingWorklist>>;
export function accountingWorklistCsv(report: AccountingWorklist) {
  return [["Observed UTC","Sandbox connection","Kind","Customer account","Customer code","Comparison ID","Statement label","Statement row","Customer export job ID",
    "Local invoice ID","Invoice number","Recorded or updated UTC","State","Overdue","Due UTC","Flags"],
    ...report.rows.map(row=>[report.asOf,report.connectionId,row.kind,row.customerAccountId,row.customerCode,row.comparisonId,row.sourceLabel,row.ordinal,row.jobId,
      row.invoiceId,row.invoiceNumber,row.observedAt,row.state,row.overdue,row.dueAt,row.flags.join(";")])];
}
