import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { evaluateAuthorization, requireAuthorization } from "@/lib/security/authorization";
import { db } from "@/lib/db";
import { readSiteAllowance } from "@/lib/billing/site-capacity";

const responseOptions = {
  headers: {
    "cache-control": "private, no-store, max-age=0",
    "pragma": "no-cache",
    "vary": "Cookie",
  },
};

type ScopedRoleAssignment = {
  userId: string;
  roleId: string;
  scopeType: "ORGANIZATION" | "SITE" | "DEPARTMENT";
  scopeId: string | null;
  assignedAt: Date;
  assignedBy: string | null;
};

export async function GET(request: NextRequest) {
  try {
    const context = await authenticateRequest(request);
    requireAuthorization(context, { organizationId: context.organizationId, permission: "administration.manage" });
    const canLinkTrainingEmployees = ["training.manage", "personnel.read"].every((permission) =>
      evaluateAuthorization(context, { organizationId: context.organizationId, permission }).allowed
    );
    const recoveryActions = (["verify", "revoke", "reset"] as const).filter(action => evaluateAuthorization(context, { organizationId: context.organizationId, permission: action === "reset" ? "security.password.reset" : `security.recovery.${action}` }).allowed);
    const [organization, sites, departments, users, roles, permissions, documentTypes, roleAssignments, siteAllowance, protectedUsers] = await Promise.all([
      db.organization.findUniqueOrThrow({ where: { id: context.organizationId }, select: { displayName: true, loginCode: true } }),
      db.site.findMany({ where: { organizationId: context.organizationId }, orderBy: { name: "asc" } }),
      db.department.findMany({ where: { organizationId: context.organizationId }, orderBy: { name: "asc" } }),
      db.user.findMany({ where: { organizationId: context.organizationId }, select: { id: true, email: true, firstName: true, lastName: true, status: true }, orderBy: { email: "asc" } }),
      db.role.findMany({ where: { organizationId: context.organizationId }, select: { id: true, name: true, systemRole: true, permissions: { select: { permission: { select: { key: true } } } } }, orderBy: { name: "asc" } }),
      db.permission.findMany({ select: { key: true, description: true }, orderBy: { key: "asc" } }),
      db.documentType.findMany({ where: { organizationId: context.organizationId }, select: { id: true, code: true, name: true, reviewMonths: true, active: true }, orderBy: [{ active: "desc" }, { name: "asc" }] }),
      db.$queryRaw<ScopedRoleAssignment[]>(Prisma.sql`
        SELECT "userId", "roleId", "scopeType", "scopeId", "assignedAt", "assignedBy"
        FROM "UserRole"
        WHERE "organizationId"=${context.organizationId}::uuid
        ORDER BY "assignedAt" ASC
      `),
      readSiteAllowance(db, context.organizationId),
      db.$queryRaw<Array<{ id: string }>>`
        SELECT u."id" FROM "User" u JOIN "PlatformIdentity" pi ON pi."sourceUserId"=u."id"
        WHERE u."organizationId"=${context.organizationId}::uuid
      `,
    ]);
    const protectedIds = new Set(protectedUsers.map(({ id }) => id));
    const accounts = users.map(user => {
      const canRevokeRoles = user.id !== context.userId && !protectedIds.has(user.id);
      return {
        ...user,
        canRevokeRoles,
        canChangeAccess: canRevokeRoles && (user.status === "ACTIVE" || user.status === "INACTIVE"),
      };
    });
    return NextResponse.json({ data: { organization, sites, departments, users: accounts, roles, permissions, documentTypes, roleAssignments, siteAllowance, canLinkTrainingEmployees, recoveryActions } }, responseOptions);
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: "Authentication required" }, { status: 401, ...responseOptions });
    if (error instanceof Error && error.message === "Access denied") return NextResponse.json({ error: "Access denied" }, { status: 403, ...responseOptions });
    return NextResponse.json({ error: "Unable to load administration" }, { status: 500, ...responseOptions });
  }
}
