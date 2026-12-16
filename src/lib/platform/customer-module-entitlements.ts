import { Prisma } from "@prisma/client";

export type EffectiveCustomerModule = {
  key: string;
  name: string;
  entitled: boolean;
  source: "PLAN" | "OVERRIDE_ENABLE" | "OVERRIDE_DISABLE";
  subscriptionId: string | null;
  planVersionId: string | null;
};

type CustomerLookup = { organizationId: string } | { customerAccountId: string };

export async function readCustomerModuleEntitlements(
  tx: Prisma.TransactionClient,
  customer: CustomerLookup,
  at: Date,
  featureKey?: string,
) {
  const account = "organizationId" in customer
    ? Prisma.sql`ca."organizationId" = ${customer.organizationId}::uuid`
    : Prisma.sql`ca."id" = ${customer.customerAccountId}::uuid`;
  const feature = featureKey === undefined ? Prisma.empty : Prisma.sql`AND f."key" = ${featureKey}`;

  const [result] = await tx.$queryRaw<{ customerAccountId: string; modules: EffectiveCustomerModule[] }[]>(Prisma.sql`
    SELECT ca."id" AS "customerAccountId",
           COALESCE(jsonb_agg(to_jsonb(module) ORDER BY module."key")
             FILTER (WHERE module."key" IS NOT NULL), '[]'::jsonb) AS "modules"
    FROM "CustomerAccount" ca
    LEFT JOIN LATERAL (
      SELECT f."key", f."name",
             CASE WHEN eo."decision" IS NOT NULL THEN eo."decision" = 'ENABLE' ELSE true END AS "entitled",
             CASE WHEN eo."decision" IS NOT NULL THEN 'OVERRIDE_' || eo."decision" ELSE 'PLAN' END AS "source",
             CASE WHEN eo."decision" IS NULL THEN plan."subscriptionId" END AS "subscriptionId",
             CASE WHEN eo."decision" IS NULL THEN plan."planVersionId" END AS "planVersionId"
      FROM "Feature" f
      LEFT JOIN LATERAL (
        SELECT o."decision"::text AS "decision"
        FROM "EntitlementOverride" o
        WHERE o."customerAccountId" = ca."id"
          AND o."featureId" = f."id"
          AND o."revokedAt" IS NULL
          AND o."effectiveFrom" <= ${at}
          AND (o."effectiveTo" IS NULL OR o."effectiveTo" > ${at})
        ORDER BY o."createdAt" DESC, (o."decision" = 'DISABLE') DESC, o."id" DESC
        LIMIT 1
      ) eo ON true
      LEFT JOIN LATERAL (
        SELECT s."id" AS "subscriptionId", s."planVersionId"
        FROM "Subscription" s
        JOIN "PlanVersion" pv ON pv."id" = s."planVersionId"
        JOIN "PlanFeature" pf ON pf."planVersionId" = pv."id"
        WHERE s."customerAccountId" = ca."id"
          AND s."status" = 'ACTIVE'
          AND s."startsAt" <= ${at}
          AND (s."endsAt" IS NULL OR s."endsAt" > ${at})
          AND pv."status" = 'ACTIVE'
          AND (pv."effectiveFrom" IS NULL OR pv."effectiveFrom" <= ${at})
          AND (pv."effectiveTo" IS NULL OR pv."effectiveTo" > ${at})
          AND pf."featureId" = f."id" AND pf."enabled" = true
        ORDER BY s."createdAt" DESC, s."id" DESC
        LIMIT 1
      ) plan ON eo."decision" IS NULL
      WHERE f."status" = 'ACTIVE' ${feature}
        AND (eo."decision" IS NOT NULL OR plan."subscriptionId" IS NOT NULL)
    ) module ON true
    WHERE ca."status" = 'ACTIVE' AND ${account}
    GROUP BY ca."id"
  `);
  return result;
}
