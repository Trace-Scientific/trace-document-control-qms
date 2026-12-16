import { Prisma } from "@prisma/client";
import { db } from "../db";
import { evaluateAuthorization, requireAuthorization, type AuthorizationContext } from "../security/authorization";
import { requirementSourceKinds, type RequirementSourceKind, type RequirementSourceLink, type RequirementSource } from "./requirement-source-types";

const sources: Record<RequirementSourceKind, {
  table: Prisma.Sql; column: Prisma.Sql; number: Prisma.Sql; title: Prisma.Sql; eligible: Prisma.Sql; permission: string;
}> = {
  QA_PLAN: { table: Prisma.sql`"QaPlan"`, column: Prisma.sql`"qaPlanId"`, number: Prisma.sql`s."planNumber"`,
    title: Prisma.sql`s.title`, eligible: Prisma.sql`s.status IN ('APPROVED', 'CLOSED')`, permission: "qa.read" },
  PT_EVENT: { table: Prisma.sql`"ProficiencyTestingEvent"`, column: Prisma.sql`"ptEventId"`, number: Prisma.sql`s."eventCode"`,
    title: Prisma.sql`(SELECT p."programCode" || ' · ' || p."providerName" FROM "ProficiencyTestingProgram" p
      WHERE p."organizationId" = s."organizationId" AND p.id = s."proficiencyTestingProgramId")`,
    eligible: Prisma.sql`s.status = 'CLOSED'`, permission: "lab_test.read" },
  VALIDATION_PROJECT: { table: Prisma.sql`"ValidationProject"`, column: Prisma.sql`"validationProjectId"`, number: Prisma.sql`s."projectNumber"`,
    title: Prisma.sql`s.title`, eligible: Prisma.sql`s.status = 'COMPLETED'`, permission: "lab_test.read" },
  MANAGEMENT_REVIEW: { table: Prisma.sql`"ManagementReview"`, column: Prisma.sql`"managementReviewId"`, number: Prisma.sql`s."reviewNumber"`,
    title: Prisma.sql`s.title`, eligible: Prisma.sql`s.status = 'COMPLETED'`, permission: "management_review.read" },
  AUDIT: { table: Prisma.sql`"Audit"`, column: Prisma.sql`"auditId"`, number: Prisma.sql`s."auditNumber"`,
    title: Prisma.sql`s.title`, eligible: Prisma.sql`s.status = 'COMPLETED'`, permission: "audit.read" },
  QUALITY_EVENT: { table: Prisma.sql`"QualityEvent"`, column: Prisma.sql`"qualityEventId"`, number: Prisma.sql`s."eventNumber"`,
    title: Prisma.sql`s.summary`, eligible: Prisma.sql`s.status = 'CLOSED'`, permission: "quality_event.read" },
};

export class RequirementSourceError extends Error {}

export function readableRequirementSourceKinds(context: AuthorizationContext) {
  return requirementSourceKinds.filter(kind => evaluateAuthorization(context, {
    organizationId: context.organizationId, permission: sources[kind].permission,
  }).allowed);
}

export async function requirementExists(context: AuthorizationContext, requirementId: string) {
  const [record] = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM "AccreditationRequirement"
    WHERE "organizationId" = ${context.organizationId}::uuid AND id = ${requirementId}::uuid
  `;
  return Boolean(record);
}

export async function searchRequirementSources(context: AuthorizationContext, { requirementId, kind, query }: {
  requirementId: string; kind: RequirementSourceKind; query: string;
}) {
  const { organizationId } = context;
  requireAuthorization(context, { organizationId, permission: "requirement_evidence.manage" });
  const source = sources[kind];
  requireAuthorization(context, { organizationId, permission: source.permission });
  return db.$queryRaw<RequirementSource[]>(Prisma.sql`
    SELECT s.id, ${source.number} AS number, ${source.title} AS title, s.status::text AS status
    FROM ${source.table} s
    WHERE s."organizationId" = ${organizationId}::uuid AND ${source.eligible}
      AND (strpos(lower(${source.number}), lower(${query})) > 0
        OR strpos(lower(${source.title}), lower(${query})) > 0 OR s.id::text = lower(${query}))
      AND NOT EXISTS (
        SELECT 1 FROM "RequirementSourceLink" link
        WHERE link."organizationId" = s."organizationId" AND link."requirementId" = ${requirementId}::uuid
          AND link."sourceKind" = ${kind} AND link."sourceId" = s.id
      )
    ORDER BY s."createdAt" DESC, s.id LIMIT 30
  `);
}

export async function listRequirementSourceLinks(
  context: AuthorizationContext,
  filter: { requirementId: string } | { programId: string },
  limit: number,
  client: Prisma.TransactionClient = db,
) {
  const { organizationId } = context;
  requireAuthorization(context, { organizationId, permission: "requirement_evidence.read" });
  const kinds = readableRequirementSourceKinds(context);
  if (!kinds.length) return [];
  const condition = "requirementId" in filter
    ? Prisma.sql`link."requirementId" = ${filter.requirementId}::uuid`
    : Prisma.sql`r."accreditationProgramId" = ${filter.programId}::uuid`;
  const queries = kinds.map(kind => {
    const source = sources[kind];
    return Prisma.sql`
      SELECT link.id, link."sourceId", link."sourceKind", r."requirementCode", ${source.number} AS number,
        ${source.title} AS title, s.status::text AS status, link.note, link."createdAt"
      FROM "RequirementSourceLink" link JOIN ${source.table} s
        ON s."organizationId" = link."organizationId" AND s.id = link."sourceId"
      JOIN "AccreditationRequirement" r ON r."organizationId" = link."organizationId" AND r.id = link."requirementId"
      WHERE link."organizationId" = ${organizationId}::uuid AND link."sourceKind" = ${kind} AND ${condition}
    `;
  });
  return client.$queryRaw<RequirementSourceLink[]>(Prisma.sql`
    ${Prisma.join(queries, " UNION ALL ")} ORDER BY "requirementCode", "createdAt" DESC, id DESC LIMIT ${limit}
  `);
}

export async function linkRequirementSource(context: AuthorizationContext, input: {
  requirementId: string; kind: RequirementSourceKind; sourceId: string; note: string;
}) {
  const { organizationId, userId } = context;
  requireAuthorization(context, { organizationId, permission: "requirement_evidence.manage" });
  const source = sources[input.kind];
  requireAuthorization(context, { organizationId, permission: source.permission });

  const note = input.note.trim();
  if (!note || note.length > 4000) throw new RequirementSourceError("Record why the source supports this requirement.");

  return db.$transaction(async tx => {
    const [requirement] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "AccreditationRequirement"
      WHERE "organizationId" = ${organizationId}::uuid AND id = ${input.requirementId}::uuid
    `;
    if (!requirement) throw new RequirementSourceError("Accreditation requirement unavailable.");
    const [record] = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT s.id FROM ${source.table} s
      WHERE s."organizationId" = ${organizationId}::uuid AND s.id = ${input.sourceId}::uuid AND ${source.eligible}
      FOR SHARE OF s
    `);
    if (!record) throw new RequirementSourceError("Select an eligible source record in this organization.");

    const [link] = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      INSERT INTO "RequirementSourceLink" ("organizationId", "requirementId", ${source.column}, note, "createdByUserId")
      VALUES (${organizationId}::uuid, ${requirement.id}::uuid, ${record.id}::uuid, ${note}, ${userId}::uuid)
      ON CONFLICT ON CONSTRAINT "RequirementSourceLink_unique_source" DO NOTHING RETURNING id
    `);
    if (!link) return { created: false };

    await tx.auditEvent.create({ data: {
      organizationId, actorUserId: userId, action: "REQUIREMENT_SOURCE_LINKED",
      entityType: "RequirementSourceLink", entityId: link.id,
      metadata: { requirementId: requirement.id, sourceKind: input.kind, sourceId: record.id },
    } });
    return { id: link.id, created: true };
  });
}
