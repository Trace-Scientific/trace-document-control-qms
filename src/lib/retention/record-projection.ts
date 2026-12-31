import { Prisma } from "@prisma/client";

/** Canonical QualityRecord retention decision at the supplied observation time.
 * q = QualityRecord, t = its tenant-bound RecordType. The longest active
 * general/type policy applies, exactly as in the existing archive guard.
 * Duration is elapsed 24-hour days, not a session timezone's calendar days.
 * "NO_POLICY" is a display/filter distinction, not a new archive permission. */
export function qualityRecordRetentionJoins(observedAt: Prisma.Sql) {
  return Prisma.sql`
    CROSS JOIN LATERAL (
      SELECT COALESCE(array_agg(h.id ORDER BY h.id), ARRAY[]::uuid[]) AS "activeHoldIds"
      FROM "LegalHold" h WHERE h."organizationId"=q."organizationId"
        AND h."entityType"='QualityRecord' AND h."entityId"=q.id AND h.status='ACTIVE'
    ) holds
    CROSS JOIN LATERAL (
      SELECT COALESCE(array_agg(p.id ORDER BY p."retentionDays" DESC,p.id), ARRAY[]::uuid[]) AS "retentionPolicyIds",
        q."createdAt" + max(p."retentionDays") * interval '24 hours' AS "retentionEligibleAt"
      FROM "RetentionPolicy" p WHERE p."organizationId"=q."organizationId" AND p.active
        AND p."recordType" IN ('QualityRecord','QualityRecord:'||t.code)
    ) policies
    CROSS JOIN LATERAL (
      SELECT CASE WHEN cardinality(holds."activeHoldIds")>0 THEN 'HELD'
        WHEN policies."retentionEligibleAt" > ${observedAt} THEN 'RETAINED'
        ELSE 'ELIGIBLE' END AS state,
      CASE WHEN cardinality(holds."activeHoldIds")>0 THEN 'HELD'
        WHEN cardinality(policies."retentionPolicyIds")=0 THEN 'NO_POLICY'
        WHEN policies."retentionEligibleAt" > ${observedAt} THEN 'RETAINED'
        ELSE 'ELIGIBLE' END AS classification
    ) retention
  `;
}

export const recordRetentionFilters = ["ALL","HELD","RETAINED","ELIGIBLE","NO_POLICY"] as const;
export type RecordRetentionClassification = Exclude<(typeof recordRetentionFilters)[number],"ALL">;
export const recordRetentionRegisterColumns = Prisma.sql`
  retention.classification AS "retentionState",
  cardinality(holds."activeHoldIds") AS "activeHoldCount",
  cardinality(policies."retentionPolicyIds") AS "retentionPolicyCount",
  policies."retentionEligibleAt"
`;

/** Serialize application-level retention policy and hold mutations with logical
 * archive decisions in the same tenant. Acquire before any entity locks.
 * The transaction releases it on commit/rollback; nothing deletes files. */
export async function lockOrganizationRetention(tx: Prisma.TransactionClient, organizationId: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"trace-qms:retention:"+organizationId.toLowerCase()},0)) IS NULL AS locked`;
}
