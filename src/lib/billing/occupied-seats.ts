import type { Prisma } from "@prisma/client";

export async function countOccupiedSeats(
  tx: Prisma.TransactionClient,
  customerAccountId: string,
  licenseClass: "FULL" | "LIMITED",
): Promise<number> {
  const [usage] = await tx.$queryRaw<Array<{ used: number }>>`
    SELECT COUNT(*)::int AS used FROM "User" u
    JOIN "CustomerAccount" a ON a."organizationId" = u."organizationId"
    WHERE a."id" = ${customerAccountId}::uuid AND u."status" IN ('ACTIVE','PENDING','LOCKED')
      AND COALESCE(u."commercialLicenseClass", 'FULL') = ${licenseClass}
  `;
  return usage.used;
}
