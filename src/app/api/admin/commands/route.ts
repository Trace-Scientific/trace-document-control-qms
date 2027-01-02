import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { requireAuthorization } from "@/lib/security/authorization";
import { requireSiteCapacity, SiteCapacityError } from "@/lib/billing/site-capacity";
import { hashPassword } from "@/lib/security/crypto";
import { changeUserAccessStatus, lockOrganizationForAccessChange, UserAccessConflict } from "@/lib/security/user-access-status";
import { classifyPresetRole, roleUsesOnlyOrganizationScope, tenantRolePresets } from "@/lib/security/tenant-role-presets";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";

const uuid = z.string().uuid();
const scopeType = z.enum(["ORGANIZATION", "SITE", "DEPARTMENT"]);
const documentTypeCode = z.string().trim().min(1).max(30).regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/).transform((value) => value.toUpperCase());
const reviewMonths = z.number().int().min(1).max(120).nullable();
const schema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("UPDATE_ORGANIZATION"), displayName: z.string().trim().min(2).max(120) }),
  z.object({ operation: z.literal("CREATE_SITE"), name: z.string().trim().min(2).max(120) }),
  z.object({ operation: z.literal("CREATE_DEPARTMENT"), name: z.string().trim().min(2).max(120), siteId: uuid.nullable() }),
  z.object({ operation: z.literal("CREATE_USER"), email: z.string().trim().toLowerCase().email().max(254), firstName: z.string().trim().min(1).max(80), lastName: z.string().trim().min(1).max(80), temporaryPassword: z.string().min(12).max(1024) }),
  z.object({ operation: z.literal("SET_USER_ACCESS_STATUS"), userId: uuid, status: z.enum(["ACTIVE", "INACTIVE"]), reason: z.string().trim().min(1).max(500) }),
  z.strictObject({ operation: z.literal("PREPARE_ROLE_PRESET"), presetName: z.string().min(2).max(100) }),
  z.object({ operation: z.literal("CREATE_ROLE"), name: z.string().trim().min(2).max(100), permissionKeys: z.array(z.string().min(1)).min(1).max(100) }),
  z.object({
    operation: z.literal("ASSIGN_ROLE"), userId: uuid, roleId: uuid, scopeType, scopeId: uuid.nullable(),
    expectedAssignedAt: z.iso.datetime({ precision: 3 }).nullable().optional(),
  }),
  z.object({
    operation: z.literal("REVOKE_ROLE"), userId: uuid, roleId: uuid,
    expectedAssignedAt: z.iso.datetime({ precision: 3 }),
    reason: z.string().trim().min(1).max(500),
  }),
  z.object({ operation: z.literal("CREATE_DOCUMENT_TYPE"), code: documentTypeCode, name: z.string().trim().min(2).max(120), reviewMonths }),
  z.object({ operation: z.literal("UPDATE_DOCUMENT_TYPE_REVIEW_INTERVAL"), documentTypeId: uuid, reviewMonths }),
  z.object({ operation: z.literal("SET_DOCUMENT_TYPE_ACTIVE"), documentTypeId: uuid, active: z.boolean() }),
]);

export async function POST(request: NextRequest) {
  try {
    const context = await authenticateRequest(request);
    requireAuthorization(context, { organizationId: context.organizationId, permission: "administration.manage" });
    const input = schema.parse(await request.json());
    if (input.operation === "REVOKE_ROLE" && !isSameOriginBrowserMutation(request)) throw new Error("Access denied");
    const result = await db.$transaction(async (tx) => {
      let entityType = "Organization", entityId = context.organizationId;
      let metadata: Record<string, unknown> = { operation: input.operation };
      if (input.operation === "UPDATE_ORGANIZATION") {
        await tx.organization.update({ where: { id: context.organizationId }, data: { displayName: input.displayName } }); metadata = { ...metadata, displayName: input.displayName };
      } else if (input.operation === "CREATE_SITE") {
        await requireSiteCapacity(tx, context.organizationId);
        const [duplicateSite]=await tx.$queryRaw<{id:string}[]>`SELECT "id" FROM "Site"
          WHERE "organizationId"=${context.organizationId}::uuid AND LOWER("name")=LOWER(${input.name}) LIMIT 1`;
        if(duplicateSite)throw new Error("Site already exists");
        const row = await tx.site.create({ data: { organizationId: context.organizationId, name: input.name } }); entityType = "Site"; entityId = row.id; metadata = { ...metadata, name: row.name };
      } else if (input.operation === "CREATE_DEPARTMENT") {
        // Serialize against other structure creation and preserve exact site scope.
        const [organization]=await tx.$queryRaw<{id:string}[]>`SELECT "id" FROM "Organization" WHERE "id"=${context.organizationId}::uuid AND "active" FOR UPDATE`;
        if(!organization)throw new Error("Access denied");
        if (input.siteId && !await tx.site.findFirst({ where: { id: input.siteId, organizationId: context.organizationId, active:true } })) throw new Error("Access denied");
        const [duplicateDepartment]=await tx.$queryRaw<{id:string}[]>`SELECT "id" FROM "Department"
          WHERE "organizationId"=${context.organizationId}::uuid AND "siteId" IS NOT DISTINCT FROM ${input.siteId}::uuid
            AND LOWER("name")=LOWER(${input.name}) LIMIT 1`;
        if(duplicateDepartment)throw new Error("Department already exists");
        const row = await tx.department.create({ data: { organizationId: context.organizationId, name: input.name, siteId: input.siteId } }); entityType = "Department"; entityId = row.id; metadata = { ...metadata, name: row.name };
      } else if (input.operation === "CREATE_USER") {
        // Serialize seat-consuming account creation for this tenant.
        await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id"=${context.organizationId}::uuid FOR UPDATE`;
        const accounts = await tx.$queryRaw<Array<{id:string;status:string}>>`
          SELECT "id","status"::text AS status FROM "CustomerAccount" WHERE "organizationId"=${context.organizationId}::uuid FOR UPDATE
        `;
        if (accounts.length) {
          if (accounts.length !== 1 || accounts[0].status !== "ACTIVE") throw new Error("Licensed user capacity unavailable");
          const limits = await tx.$queryRaw<Array<{allowance:number|null}>>`
            SELECT COALESCE(s."contractIncludedFullUsers",pv."includedFullUsers") AS allowance
            FROM "Subscription" s JOIN "PlanVersion" pv ON pv."id"=s."planVersionId"
            WHERE s."customerAccountId"=${accounts[0].id}::uuid AND s."status"='ACTIVE'
              AND s."startsAt"<=CURRENT_TIMESTAMP AND (s."endsAt" IS NULL OR s."endsAt">CURRENT_TIMESTAMP)
            FOR UPDATE OF s
          `;
          if (limits.length !== 1 || limits[0].allowance === null) throw new Error("Licensed user capacity unavailable");
          const [usage] = await tx.$queryRaw<Array<{used:number}>>`
            SELECT COUNT(*)::int AS used FROM "User" WHERE "organizationId"=${context.organizationId}::uuid
              AND "status" IN ('ACTIVE','PENDING','LOCKED')
              AND COALESCE("commercialLicenseClass",'FULL')='FULL'
          `;
          if (usage.used >= limits[0].allowance) throw new Error("Licensed full-user capacity reached");
        }
        const row = await tx.user.create({ data: { organizationId: context.organizationId, email: input.email, firstName: input.firstName, lastName: input.lastName, status: "ACTIVE" } });
        if (accounts.length) await tx.$executeRaw`UPDATE "User" SET "commercialLicenseClass"=\'FULL\' WHERE "id"=${row.id}::uuid AND "organizationId"=${context.organizationId}::uuid`;
        await tx.credential.create({ data: { organizationId: context.organizationId, userId: row.id, passwordHash: hashPassword(input.temporaryPassword) } }); entityType = "User"; entityId = row.id; metadata = { ...metadata, email: row.email };
      } else if (input.operation === "SET_USER_ACCESS_STATUS") {
        const change = await changeUserAccessStatus(tx, context, input);
        entityType = "User";
        entityId = input.userId;
        metadata = { ...metadata, ...change };
      } else if (input.operation === "PREPARE_ROLE_PRESET") {
        await lockOrganizationForAccessChange(tx, context);
        const preset = tenantRolePresets.find(item => item.name === input.presetName);
        if (!preset) throw new UserAccessConflict("Unknown role preset. Refresh Users & access.");
        const roles = await tx.role.findMany({
          where: { organizationId: context.organizationId, name: { equals: preset.name, mode: "insensitive" } },
          select: { id: true, name: true, permissions: { select: { permission: { select: { key: true } } } } },
        });
        const match = classifyPresetRole(preset, roles.map(role => ({ id: role.id, name: role.name, permissions: role.permissions.map(item => item.permission.key) })));
        if (match.kind === "CONFLICT") throw new UserAccessConflict("A role with this name has different permissions. Review the existing role or create a separately named custom role.");
        const allowed = await tx.permission.findMany({ where: { key: { in: [...preset.permissions] } }, select: { id: true, key: true } });
        if (allowed.length !== preset.permissions.length) throw new UserAccessConflict("This role preset is unavailable.");
        const row = match.kind === "REUSE" ? { id: match.roleId } : await tx.role.create({
          data: { organizationId: context.organizationId, name: preset.name, permissions: { create: allowed.map(permission => ({ permissionId: permission.id })) } },
        });
        entityType = "Role"; entityId = row.id;
        metadata = { ...metadata, name: preset.name, permissions: [...preset.permissions].sort(), reused: match.kind === "REUSE" };
      } else if (input.operation === "CREATE_ROLE") {
        await lockOrganizationForAccessChange(tx, context);
        const existing = await tx.role.findFirst({
          where: { organizationId: context.organizationId, name: { equals: input.name, mode: "insensitive" } }, select: { id: true },
        });
        if (existing) throw new UserAccessConflict("A role with this name already exists. Review the existing role or choose a distinct name.");
        const allowed = await tx.permission.findMany({ where: { key: { in: input.permissionKeys } }, select: { id: true, key: true } });
        if (allowed.length !== new Set(input.permissionKeys).size) throw new Error("Unknown permission");
        const row = await tx.role.create({ data: { organizationId: context.organizationId, name: input.name, permissions: { create: allowed.map((permission) => ({ permissionId: permission.id })) } } }); entityType = "Role"; entityId = row.id; metadata = { ...metadata, name: row.name, permissions: allowed.map((permission) => permission.key).sort() };
      } else if (input.operation === "ASSIGN_ROLE") {
        await lockOrganizationForAccessChange(tx, context);
        const [user, role] = await Promise.all([
          tx.user.findFirst({
            where: { id: input.userId, organizationId: context.organizationId },
            select: { id: true },
          }),
          tx.role.findFirst({
            where: { id: input.roleId, organizationId: context.organizationId },
            select: { id: true, permissions: { select: { permission: { select: { key: true } } } } },
          }),
        ]);
        if (!user || !role) throw new Error("Access denied");
        if (input.scopeType !== "ORGANIZATION" && roleUsesOnlyOrganizationScope(role.permissions.map(({ permission }) => permission.key))) {
          throw new Error("Organization-wide role scope required");
        }
        if (input.scopeType === "ORGANIZATION") {
          if (input.scopeId !== null) throw new Error("Invalid role scope");
        } else if (input.scopeType === "SITE") {
          if (!input.scopeId || !await tx.site.findFirst({ where: { id: input.scopeId, organizationId: context.organizationId, active: true } })) throw new Error("Invalid role scope");
        } else if (!input.scopeId || !await tx.department.findFirst({ where: { id: input.scopeId, organizationId: context.organizationId, active: true } })) {
          throw new Error("Invalid role scope");
        }
        if (input.expectedAssignedAt !== undefined) {
          const current = await tx.userRole.findUnique({
            where: { organizationId_userId_roleId: { organizationId: context.organizationId, userId: user.id, roleId: role.id } },
            select: { assignedAt: true },
          });
          if (input.expectedAssignedAt !== (current?.assignedAt.toISOString() ?? null)) {
            throw new UserAccessConflict("The role assignment changed. Refresh Users & access and review its current scope.");
          }
        }
        await tx.$executeRaw(Prisma.sql`
          INSERT INTO "UserRole" ("organizationId","userId","roleId","assignedAt","assignedBy","scopeType","scopeId")
          VALUES (${context.organizationId}::uuid,${user.id}::uuid,${role.id}::uuid,clock_timestamp(),${context.userId}::uuid,${input.scopeType},${input.scopeId}::uuid)
          ON CONFLICT ("organizationId","userId","roleId") DO UPDATE
          SET "assignedAt"=GREATEST(EXCLUDED."assignedAt", "UserRole"."assignedAt" + interval '1 millisecond'),
            "assignedBy"=EXCLUDED."assignedBy","scopeType"=EXCLUDED."scopeType","scopeId"=EXCLUDED."scopeId"
        `);
        entityType = "UserRole"; entityId = user.id; metadata = { ...metadata, roleId: role.id, scopeType: input.scopeType, scopeId: input.scopeId };
      } else if (input.operation === "REVOKE_ROLE") {
        if (context.userId === input.userId) throw new UserAccessConflict("Ask another administrator to remove your role.");
        await lockOrganizationForAccessChange(tx, context);
        const [removed] = await tx.$queryRaw<Array<{ scopeType: string; scopeId: string | null; assignedBy: string | null }>>`
          DELETE FROM "UserRole" ur
          WHERE ur."organizationId"=${context.organizationId}::uuid AND ur."userId"=${input.userId}::uuid
            AND ur."roleId"=${input.roleId}::uuid AND ur."assignedAt"=${input.expectedAssignedAt}::timestamptz
            AND NOT EXISTS (SELECT 1 FROM "PlatformIdentity" pi WHERE pi."sourceUserId"=ur."userId")
          RETURNING ur."scopeType", ur."scopeId", ur."assignedBy"
        `;
        if (!removed) throw new UserAccessConflict("The role assignment is unavailable or has changed. Refresh Users & access and review it.");
        entityType = "UserRole";
        entityId = input.userId;
        metadata = { ...metadata, roleId: input.roleId, assignedAt: input.expectedAssignedAt, ...removed };
      } else if (input.operation === "CREATE_DOCUMENT_TYPE") {
        const duplicate = await tx.documentType.findFirst({ where: { organizationId: context.organizationId, OR: [{ code: input.code }, { name: { equals: input.name, mode: "insensitive" } }] }, select: { id: true } });
        if (duplicate) throw new Error("Document type already exists");
        const row = await tx.documentType.create({ data: { organizationId: context.organizationId, code: input.code, name: input.name, reviewMonths: input.reviewMonths, active: true } });
        entityType = "DocumentType"; entityId = row.id; metadata = { ...metadata, code: row.code, name: row.name, reviewMonths: row.reviewMonths, active: row.active };
      } else if (input.operation === "UPDATE_DOCUMENT_TYPE_REVIEW_INTERVAL") {
        const row = await tx.documentType.findFirst({ where: { id: input.documentTypeId, organizationId: context.organizationId } });
        if (!row) throw new Error("Access denied");
        const updated = await tx.documentType.update({ where: { id: row.id }, data: { reviewMonths: input.reviewMonths } });
        entityType = "DocumentType"; entityId = updated.id; metadata = { ...metadata, code: updated.code, name: updated.name, priorReviewMonths: row.reviewMonths, reviewMonths: updated.reviewMonths, active: updated.active };
      } else {
        const row = await tx.documentType.findFirst({ where: { id: input.documentTypeId, organizationId: context.organizationId } });
        if (!row) throw new Error("Access denied");
        const updated = await tx.documentType.update({ where: { id: row.id }, data: { active: input.active } });
        entityType = "DocumentType"; entityId = updated.id; metadata = { ...metadata, code: updated.code, name: updated.name, active: updated.active };
      }
      await tx.auditEvent.create({ data: { organizationId: context.organizationId, actorUserId: context.userId, action: input.operation, entityType, entityId,
        reason: input.operation === "REVOKE_ROLE" ? input.reason : undefined, metadata: metadata as Prisma.InputJsonValue } });
      return { entityType, entityId };
    });
    return NextResponse.json({ data: result }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    if (error instanceof Error && error.message === "Access denied") return NextResponse.json({ error: "Access denied" }, { status: 403 });
    if (error instanceof SiteCapacityError || error instanceof UserAccessConflict) return NextResponse.json({ error: error.message }, { status: 409 });
    if (error instanceof z.ZodError) {
      const details = error.issues.map((issue) => ({ field: issue.path.join("."), message: issue.message }));
      return NextResponse.json({ error: "Invalid administration request", details }, { status: 400 });
    }
    if (error instanceof Error && ["Site already exists","Department already exists"].includes(error.message)) return NextResponse.json({error:error.message+". Review the existing organization structure."},{status:409});
    if (error instanceof Error && error.message === "Document type already exists") return NextResponse.json({ error: "A document type with that code or name already exists." }, { status: 409 });
    if (error instanceof Error && error.message === "Organization-wide role scope required") return NextResponse.json({ error: "This role requires organization-wide scope." }, { status: 409 });
    if (error instanceof Error && error.message === "Invalid role scope") return NextResponse.json({ error: "The selected role scope is invalid or inactive." }, { status: 409 });
    if (error instanceof Error && ["Licensed user capacity unavailable","Licensed full-user capacity reached"].includes(error.message)) return NextResponse.json({ error: error.message }, { status: 409 });
    return NextResponse.json({ error: "Administration change could not be completed" }, { status: 409 });
  }
}
