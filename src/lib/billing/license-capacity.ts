import type { Prisma } from "@prisma/client";
import { SubscriptionConflictError } from "../platform/subscriptions";

type License = "FULL" | "LIMITED" | "NON_BILLABLE" | null;

export async function lockLicenseCapacity(tx: Prisma.TransactionClient, accountId: string) {
  await tx.$queryRaw`SELECT o."id" FROM "Organization" o JOIN "CustomerAccount" a ON a."organizationId"=o."id" WHERE a."id"=${accountId}::uuid FOR UPDATE OF o`;
  await tx.$queryRaw`SELECT "id" FROM "CustomerAccount" WHERE "id"=${accountId}::uuid FOR UPDATE`;
}

export async function requireLicenseCapacity(tx: Prisma.TransactionClient, accountId: string, previous: License, next: License) {
  const target = next ?? "FULL";
  if (target === "NON_BILLABLE" || target === (previous ?? "FULL")) return;
  const limits = await tx.$queryRaw<Array<{full:number|null;limited:number|null}>>`
    SELECT COALESCE(s."contractIncludedFullUsers",pv."includedFullUsers") AS "full",
      s."contractIncludedLimitedUsers" AS "limited"
    FROM "Subscription" s JOIN "PlanVersion" pv ON pv."id"=s."planVersionId"
    WHERE s."customerAccountId"=${accountId}::uuid AND s."status"='ACTIVE'
      AND s."startsAt"<=CURRENT_TIMESTAMP AND (s."endsAt" IS NULL OR s."endsAt">CURRENT_TIMESTAMP)
    FOR UPDATE OF s
  `;
  if (limits.length !== 1) throw new SubscriptionConflictError();
  const allowance = target === "FULL" ? limits[0].full : limits[0].limited;
  if (allowance === null) throw new SubscriptionConflictError();
  const [usage] = await tx.$queryRaw<Array<{used:number}>>`
    SELECT COUNT(*)::int AS used FROM "User" u JOIN "CustomerAccount" a ON a."organizationId"=u."organizationId"
    WHERE a."id"=${accountId}::uuid AND u."status" IN ('ACTIVE','PENDING','LOCKED')
      AND COALESCE(u."commercialLicenseClass",'FULL')=${target}
  `;
  if (usage.used >= allowance) throw new SubscriptionConflictError();
}
