import { Prisma } from "@prisma/client";
import { db } from "../db";
import {
  AudienceDistributionConflictError, AudienceDistributionValidationError, DISTRIBUTION_ACTION, MAX_DISTRIBUTION_RECIPIENTS,
  buildDistributionPreview, distributionRequestDigest, type AudienceDistributionStore,
  type AudienceGroup, type AudienceReference, type AudienceOption, type DistributionConfirmation, type DistributionOptions,
  type DistributionReceipt, type ScopedDistributionCommand,
} from "./audience-distribution";

type Reader = Prisma.TransactionClient;
type Version = { versionId: string; documentId: string; documentNumber: string; title: string; revisionLabel: string; contentHash: string };

// A recipient must be able to use the existing organization-wide acknowledgment route.
// Resolve all three audience types in one tenant-scoped query, avoiding per-site/department reads.
export async function resolveAudienceGroups(organizationId: string, client: Reader = db, selected?: AudienceReference[]) {
  const filter = selected
    ? Prisma.sql`WHERE (a.type, a.id) IN (${Prisma.join(selected.map(ref => Prisma.sql`(${ref.type}::text, ${ref.id}::uuid)`))})`
    : Prisma.empty;
  return client.$queryRaw<AudienceGroup[]>(Prisma.sql`
    WITH eligible AS (
      SELECT DISTINCT u.id
      FROM "User" u
      JOIN "UserRole" ur ON ur."organizationId"=u."organizationId" AND ur."userId"=u.id
      JOIN "RolePermission" rp ON rp."roleId"=ur."roleId"
      JOIN "Permission" p ON p.id=rp."permissionId"
      WHERE u."organizationId"=${organizationId}::uuid AND u.status='ACTIVE'
        AND ur."scopeType"='ORGANIZATION' AND ur."scopeId" IS NULL AND p.key='document.acknowledge'
    ), audiences AS (
      SELECT 'ROLE'::text AS type, r.id, r.name
      FROM "Role" r
      WHERE r."organizationId"=${organizationId}::uuid AND EXISTS (
        SELECT 1 FROM "RolePermission" rp JOIN "Permission" p ON p.id=rp."permissionId"
        WHERE rp."roleId"=r.id AND p.key='document.acknowledge'
      )
      UNION ALL SELECT 'SITE', s.id, s.name
      FROM "Site" s WHERE s."organizationId"=${organizationId}::uuid AND s.active
      UNION ALL SELECT 'DEPARTMENT', d.id,
        CASE WHEN s.id IS NOT NULL THEN d.name || ' · ' || s.name ELSE d.name END
      FROM "Department" d LEFT JOIN "Site" s ON s."organizationId"=d."organizationId" AND s.id=d."siteId"
      WHERE d."organizationId"=${organizationId}::uuid AND d.active AND (d."siteId" IS NULL OR s.active)
    ), members AS (
      SELECT 'ROLE'::text AS type, ur."roleId" AS id, ur."userId" AS "userId"
        FROM "UserRole" ur WHERE ur."organizationId"=${organizationId}::uuid
      UNION ALL SELECT 'SITE', sm."siteId", sm."userId"
        FROM "UserSiteMembership" sm WHERE sm."organizationId"=${organizationId}::uuid
      UNION ALL SELECT 'DEPARTMENT', dm."departmentId", dm."userId"
        FROM "UserDepartmentMembership" dm WHERE dm."organizationId"=${organizationId}::uuid
    )
    SELECT a.type, a.id, a.name,
      COALESCE(array_agg(DISTINCT e.id ORDER BY e.id) FILTER (WHERE e.id IS NOT NULL), ARRAY[]::uuid[]) AS "userIds"
    FROM audiences a LEFT JOIN members m ON m.type=a.type AND m.id=a.id
      LEFT JOIN eligible e ON e.id=m."userId"
    ${filter}
    GROUP BY a.type, a.id, a.name ORDER BY a.type, a.name, a.id
  `);
}

export async function listEffectiveDistributionDocuments(organizationId: string, client: Reader = db) {
  const versions = await client.documentVersion.findMany({
    where: { organizationId, status: "EFFECTIVE" },
    select: { id: true, revisionLabel: true, document: { select: { documentNumber: true, title: true } } },
    orderBy: [{ document: { documentNumber: "asc" } }, { id: "asc" }],
  });
  return versions.map(version => ({ versionId: version.id, documentNumber: version.document.documentNumber,
    title: version.document.title, revisionLabel: version.revisionLabel }));
}

async function loadVersion(organizationId: string, versionId: string, client: Reader, lock: boolean) {
  const [version] = await client.$queryRaw<Version[]>(Prisma.sql`
    SELECT v.id AS "versionId", v."documentId", d."documentNumber", d.title, v."revisionLabel", v."contentHash"
    FROM "DocumentVersion" v JOIN "Document" d ON d."organizationId"=v."organizationId" AND d.id=v."documentId"
    WHERE v."organizationId"=${organizationId}::uuid AND v.id=${versionId}::uuid AND v.status='EFFECTIVE'
    ${lock ? Prisma.sql`FOR UPDATE OF v` : Prisma.empty}
  `);
  return version;
}

export async function lockEffectiveDistributionVersion(organizationId: string, versionId: string, client: Reader) {
  return loadVersion(organizationId, versionId, client, true);
}

async function currentSnapshot(command: ScopedDistributionCommand, version: Version, client: Reader) {
  const groups = await resolveAudienceGroups(command.organizationId, client, command.audiences);
  const recipientUserIds = [...new Set(groups.flatMap(group => group.userIds))];
  // Enforce a bounded recipient union before the existing-assignment query.
  if (recipientUserIds.length > MAX_DISTRIBUTION_RECIPIENTS) throw new AudienceDistributionValidationError("Select no more than 2,000 distinct recipients.");
  const existing = recipientUserIds.length ? await client.acknowledgmentAssignment.findMany({
    where: { organizationId: command.organizationId, documentVersionId: command.versionId, assignedToUserId: { in: recipientUserIds } },
    select: { assignedToUserId: true },
  }) : [];
  const document = { versionId: version.versionId, documentNumber: version.documentNumber, title: version.title, revisionLabel: version.revisionLabel };
  return buildDistributionPreview(command, { document, contentHash: version.contentHash, groups, existingUserIds: existing.map(row => row.assignedToUserId) });
}

type ReceiptEvent = { id: string; actorUserId: string | null; occurredAt: Date; entityId: string | null; metadata: Prisma.JsonValue };
function readReceipt(event: ReceiptEvent): DistributionReceipt | null {
  if (!event.metadata || typeof event.metadata !== "object" || Array.isArray(event.metadata)) return null;
  const { receipt } = event.metadata;
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) return null;
  const { document, audiences, dueAt, created, skippedExisting } = receipt;
  if (!document || typeof document !== "object" || Array.isArray(document) ||
      typeof document.versionId !== "string" || document.versionId !== event.entityId ||
      typeof document.documentNumber !== "string" || typeof document.title !== "string" || typeof document.revisionLabel !== "string" ||
      !Array.isArray(audiences) || typeof dueAt !== "string" || typeof created !== "number" || !Number.isSafeInteger(created) || created < 0 ||
      typeof skippedExisting !== "number" || !Number.isSafeInteger(skippedExisting) || skippedExisting < 0) return null;
  const options: AudienceOption[] = [];
  for (const audience of audiences) {
    if (!audience || typeof audience !== "object" || Array.isArray(audience) ||
      (audience.type !== "ROLE" && audience.type !== "SITE" && audience.type !== "DEPARTMENT") ||
      typeof audience.id !== "string" || typeof audience.name !== "string" || typeof audience.memberCount !== "number") return null;
    options.push({ type: audience.type, id: audience.id, name: audience.name, memberCount: audience.memberCount });
  }
  return { submissionId: event.id, document: { versionId: document.versionId, documentNumber: document.documentNumber,
    title: document.title, revisionLabel: document.revisionLabel }, audiences: options, assignedAt: event.occurredAt.toISOString(),
    dueAt, created, skippedExisting, replayed: true };
}

async function recordedReceipt(command: DistributionConfirmation, client: Reader) {
  const event = await client.auditEvent.findFirst({
    where: { id: command.submissionId, organizationId: command.organizationId, action: DISTRIBUTION_ACTION },
    select: { id: true, actorUserId: true, occurredAt: true, entityId: true, metadata: true },
  });
  if (!event) return null;
  const receipt = readReceipt(event);
  const metadata = event.metadata as Prisma.JsonObject;
  if (!receipt || event.actorUserId !== command.actorUserId || event.entityId !== command.versionId ||
      metadata.requestDigest !== distributionRequestDigest(command)) {
    throw new AudienceDistributionConflictError("The submission reference does not match this distribution request.");
  }
  return receipt;
}

export class PrismaAudienceDistributionStore implements AudienceDistributionStore {
  async listOptions(organizationId: string, actorUserId: string): Promise<DistributionOptions> {
    return db.$transaction(async client => {
      const [documents, groups, events] = await Promise.all([
        listEffectiveDistributionDocuments(organizationId, client),
        resolveAudienceGroups(organizationId, client),
        client.auditEvent.findMany({ where: { organizationId, actorUserId, action: DISTRIBUTION_ACTION },
          select: { id: true, actorUserId: true, occurredAt: true, entityId: true, metadata: true },
          orderBy: [{ occurredAt: "desc" }, { id: "desc" }], take: 20 }),
      ]);
      return { documents, audiences: groups.map(({ type, id, name, userIds }) => ({ type, id, name, memberCount: userIds.length })),
        recentReceipts: events.flatMap(event => { const receipt = readReceipt(event); return receipt ? [receipt] : []; }) };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  async preview(command: ScopedDistributionCommand) {
    return db.$transaction(async client => {
      const version = await loadVersion(command.organizationId, command.versionId, client, false);
      if (!version) throw new AudienceDistributionValidationError("Only an effective tenant document version can be distributed.");
      return (await currentSnapshot(command, version, client)).preview;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  async assign(command: DistributionConfirmation): Promise<DistributionReceipt> {
    try {
      return await db.$transaction(async client => {
        const saved = await recordedReceipt(command, client);
        if (saved) return saved;
        // Serialize all distribution paths for the exact effective revision, and
        // block concurrent retirement/supersession before writing assignments.
        const version = await lockEffectiveDistributionVersion(command.organizationId, command.versionId, client);
        const retry = await recordedReceipt(command, client);
        if (retry) return retry;
        if (!version) throw new AudienceDistributionConflictError("The selected document is no longer effective.");
        if (command.dueAt <= command.assignedAt) throw new AudienceDistributionValidationError("Due date must be in the future.");
        const { preview, recipientUserIds, newRecipientUserIds } = await currentSnapshot(command, version, client);
        if (preview.previewDigest !== command.previewDigest) throw new AudienceDistributionConflictError();
        if (newRecipientUserIds.length) await client.acknowledgmentAssignment.createMany({
          data: newRecipientUserIds.map(userId => ({ organizationId: command.organizationId,
            documentId: version.documentId, documentVersionId: version.versionId, assignedToUserId: userId,
            assignedByUserId: command.actorUserId, assignedAt: command.assignedAt, dueAt: command.dueAt })),
        });
        const receipt = { document: preview.document, audiences: preview.audiences, dueAt: preview.dueAt,
          created: newRecipientUserIds.length, skippedExisting: preview.skippedExisting };
        // The append-only audit event is also the durable exact-retry receipt.
        await client.auditEvent.create({ data: { id: command.submissionId, organizationId: command.organizationId,
          actorUserId: command.actorUserId, action: DISTRIBUTION_ACTION, entityType: "DocumentVersion",
          entityId: version.versionId, occurredAt: command.assignedAt,
          metadata: { requestDigest: distributionRequestDigest(command), previewDigest: command.previewDigest, receipt,
            recipientUserIds, createdRecipientUserIds: newRecipientUserIds },
        } });
        return { ...receipt, submissionId: command.submissionId, assignedAt: command.assignedAt.toISOString(), replayed: false };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2002" || error.code === "P2034")) {
        const receipt = await recordedReceipt(command, db);
        if (receipt) return receipt;
        throw new AudienceDistributionConflictError();
      }
      throw error;
    }
  }
}

// Compatibility adapters for the existing single-audience endpoints. They now
// share recipient eligibility, effective revision locking and duplicate handling.
export async function listLegacyAudienceOptions(organizationId: string) {
  return db.$transaction(async client => {
    const [documents, groups] = await Promise.all([
      listEffectiveDistributionDocuments(organizationId, client), resolveAudienceGroups(organizationId, client),
    ]);
    const options = groups.map(({ type, id, name, userIds }) => ({ type, id, name, memberCount: userIds.length }));
    const forType = (type: AudienceReference["type"]) => options.filter(a => a.type === type).map(({ id, name, memberCount }) => ({ id, name, memberCount }));
    return { documents, roles: forType("ROLE"), sites: forType("SITE"), departments: forType("DEPARTMENT") };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

export async function assignLegacyAudience(input: {
  organizationId: string; audience: AudienceReference; versionId: string; dueAt: Date; assignedAt: Date; assignedByUserId: string;
}) {
  return db.$transaction(async client => {
    const version = await lockEffectiveDistributionVersion(input.organizationId, input.versionId, client);
    if (!version) throw new AudienceDistributionValidationError("Only an effective tenant document version can be distributed.");
    const [group] = await resolveAudienceGroups(input.organizationId, client, [input.audience]);
    if (!group?.userIds.length) throw new AudienceDistributionValidationError("Audience must contain active acknowledgment-enabled members.");
    const recipientUserIds = group.userIds;
    const existing = await client.acknowledgmentAssignment.findMany({
      where: { organizationId: input.organizationId, documentVersionId: version.versionId, assignedToUserId: { in: recipientUserIds } },
      select: { assignedToUserId: true },
    });
    const existingIds = new Set(existing.map(row => row.assignedToUserId));
    const createdRecipientUserIds = recipientUserIds.filter(userId => !existingIds.has(userId));
    if (createdRecipientUserIds.length) await client.acknowledgmentAssignment.createMany({
      data: createdRecipientUserIds.map(userId => ({ organizationId: input.organizationId, documentId: version.documentId,
        documentVersionId: version.versionId, assignedToUserId: userId, assignedByUserId: input.assignedByUserId,
        assignedAt: input.assignedAt, dueAt: input.dueAt })),
    });
    const skippedExisting = recipientUserIds.length - createdRecipientUserIds.length;
    const role = group.type === "ROLE";
    const scope = role ? { roleId: group.id, roleName: group.name } : { audienceType: group.type, audienceId: group.id, audienceName: group.name };
    await client.auditEvent.create({ data: { organizationId: input.organizationId, actorUserId: input.assignedByUserId,
      action: role ? "DOCUMENT_ACKNOWLEDGMENT_ROLE_AUDIENCE_ASSIGNED" : "DOCUMENT_ACKNOWLEDGMENT_ORGANIZATIONAL_AUDIENCE_ASSIGNED",
      entityType: "DocumentVersion", entityId: version.versionId, occurredAt: input.assignedAt,
      metadata: { ...scope, recipientUserIds, createdRecipientUserIds, skippedExisting, dueAt: input.dueAt.toISOString() },
    } });
    return { created: createdRecipientUserIds.length, skippedExisting, recipientUserIds };
  });
}
