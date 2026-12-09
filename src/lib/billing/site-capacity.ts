import { Prisma } from "@prisma/client";

export type SiteAllowance =
  | { status: "UNLINKED" | "ONBOARDING" | "UNAVAILABLE" }
  | { status: "LIMITED"; allowance: number };

async function resolveSiteAllowance(
  db: Pick<Prisma.TransactionClient, "$queryRaw">,
  organizationId: string,
  lockSubscriptions: boolean,
): Promise<SiteAllowance> {
  const rows = await db.$queryRaw<Array<{ accountStatus: string; subscriptionId: string | null; allowance: number | null }>>(Prisma.sql`
    SELECT a."status"::text AS "accountStatus", s."id" AS "subscriptionId", s."allowance"
    FROM "CustomerAccount" a
    LEFT JOIN LATERAL (
      SELECT s."id", s."contractIncludedSites" AS "allowance"
      FROM "Subscription" s
      WHERE s."customerAccountId" = a."id" AND s."status" IN ('ACTIVE', 'SUSPENDED')
        AND s."startsAt" <= CURRENT_TIMESTAMP AND (s."endsAt" IS NULL OR s."endsAt" > CURRENT_TIMESTAMP)
      ORDER BY s."id"
      LIMIT 2
      ${lockSubscriptions ? Prisma.sql`FOR SHARE OF s` : Prisma.empty}
    ) s ON true
    WHERE a."organizationId" = ${organizationId}::uuid
  `);
  if (rows.length === 0) return { status: "UNLINKED" };
  if (rows.length !== 1) return { status: "UNAVAILABLE" };

  const [customer] = rows;
  if (customer.accountStatus === "SUSPENDED" || customer.accountStatus === "TERMINATED") return { status: "UNAVAILABLE" };
  if (!customer.subscriptionId && (customer.accountStatus === "PROSPECT" || customer.accountStatus === "ONBOARDING")) {
    return { status: "ONBOARDING" };
  }
  return customer.allowance === null
    ? { status: "UNAVAILABLE" }
    : { status: "LIMITED", allowance: customer.allowance };
}

export async function readSiteAllowance(
  db: Pick<Prisma.TransactionClient, "$queryRaw">,
  organizationId: string,
) {
  return resolveSiteAllowance(db, organizationId, false);
}

export class SiteCapacityError extends Error {}

export async function requireSiteCapacity(tx: Prisma.TransactionClient, organizationId: string) {
  // Serialize site additions for the organization and hold its effective allowance until commit.
  const [organization] = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "Organization" WHERE "id" = ${organizationId}::uuid AND "active" FOR UPDATE
  `;
  if (!organization) throw new SiteCapacityError("Site creation requires an active laboratory.");
  const capacity = await resolveSiteAllowance(tx, organizationId, true);
  if (capacity.status === "UNAVAILABLE") {
    throw new SiteCapacityError("Site allowance is unavailable. Ask your Trace QMS administrator to review the subscription.");
  }
  if (capacity.status === "LIMITED") {
    const used = await tx.site.count({ where: { organizationId, active: true } });
    if (used >= capacity.allowance) {
      throw new SiteCapacityError("Site allowance reached. Ask your Trace QMS administrator to review the subscription.");
    }
  }
}
