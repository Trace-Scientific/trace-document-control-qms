import type { NextRequest } from "next/server";
import { Prisma, type AuthenticationScope } from "@prisma/client";
import { authenticateRequest } from "../security/authenticated-request";
import type { AuthorizationContext } from "../security/authorization";
import { db } from "../db";

export type ClientBillingPermission="billing.read"|"billing.contacts.manage"|"billing.payment.manage";
const billingPermissions: readonly ClientBillingPermission[] = ["billing.read", "billing.contacts.manage", "billing.payment.manage"];
type BillingScope = { customerAccountId: string; organizationId: string; userId: string };
type BillingActor = Pick<AuthorizationContext, "organizationId" | "userId">;
export class ClientBillingAccessDenied extends Error {
 constructor(){super("Billing access denied");this.name="ClientBillingAccessDenied";}
}
export async function withClientBillingScope<T>(request:NextRequest,permission:ClientBillingPermission,read:(tx:Prisma.TransactionClient,scope:BillingScope)=>Promise<T>):Promise<T>{
 const actor = await authenticateRequest(request, "LABORATORY");
 return withAuthenticatedClientBillingScope(actor, permission, read);
}

export async function withRequiredClientBillingGrants<T>(
 request: NextRequest,
 permissions: readonly ClientBillingPermission[],
 read: (tx: Prisma.TransactionClient, scope: BillingScope) => Promise<T>,
): Promise<T> {
 const actor = await authenticateRequest(request, "LABORATORY");
 return withBillingGrants(actor, permissions, (tx, scope, grants) => {
   if (!permissions.every(permission => grants.includes(permission))) throw new ClientBillingAccessDenied();
   return read(tx, scope);
 });
}

export function withAuthenticatedClientBillingScope<T>(
 actor: BillingActor, permission: ClientBillingPermission, read: (tx: Prisma.TransactionClient, scope: BillingScope) => Promise<T>,
): Promise<T> {
 return withBillingGrants(actor, [permission], (tx, scope) => read(tx, scope));
}

/** Read a shared billing workspace only after confirming at least one current
 * persisted billing grant. The caller must still check any action-specific
 * permission before accessing financial records. */
export async function withAnyClientBillingGrant<T>(
 request:NextRequest,
 read:(tx:Prisma.TransactionClient,scope:BillingScope,grants:readonly ClientBillingPermission[])=>Promise<T>,
):Promise<T>{
 const actor=await authenticateRequest(request,"LABORATORY");
 return withBillingGrants(actor,billingPermissions,read);
}

export async function getClientBillingPermissions(request: NextRequest) {
 const actor = await authenticateRequest(request, "LABORATORY");
 return withBillingGrants(actor, billingPermissions, (_tx, _scope, grants) => Promise.resolve(grants));
}

export async function canOpenClientBilling(
 session: BillingActor & { scope: AuthenticationScope }, permissionKeys: readonly string[],
): Promise<boolean> {
 if (session.scope !== "LABORATORY" || !billingPermissions.some(permission => permissionKeys.includes(permission))) return false;
 try {
   return await withBillingGrants(session, billingPermissions, async () => true);
 } catch (error) {
   if (error instanceof ClientBillingAccessDenied) return false;
   throw error;
 }
}

function withBillingGrants<T>(actor: BillingActor, permissions: readonly ClientBillingPermission[],
 read: (tx: Prisma.TransactionClient, scope: BillingScope, grants: ClientBillingPermission[]) => Promise<T>): Promise<T> {
 return db.$transaction(async tx=>{
 // Recheck actual persisted organization-scoped assignment rather than relying
 // on the authentication helper's fallback for missing scope assignments.
 const grants=await tx.$queryRaw<Array<{key:ClientBillingPermission}>>`
 SELECT DISTINCT p."key" FROM "User" u JOIN "Organization" o ON o."id"=u."organizationId"
 JOIN "UserRole" ur ON ur."organizationId"=u."organizationId" AND ur."userId"=u."id"
 JOIN "RolePermission" rp ON rp."roleId"=ur."roleId"
 JOIN "Permission" p ON p."id"=rp."permissionId"
 WHERE u."id"=${actor.userId}::uuid AND u."organizationId"=${actor.organizationId}::uuid
 AND u."status"='ACTIVE' AND o."active"=true
 AND ur."scopeType"='ORGANIZATION' AND ur."scopeId" IS NULL AND p."key" IN (${Prisma.join(permissions)})
 `;
 if(!grants.length)throw new ClientBillingAccessDenied();
 const accounts=await tx.$queryRaw<Array<{id:string;status:string}>>`
 SELECT "id","status"::text AS "status" FROM "CustomerAccount"
 WHERE "organizationId"=${actor.organizationId}::uuid LIMIT 2
 `;
 if(accounts.length!==1||accounts[0].status!=="ACTIVE")throw new ClientBillingAccessDenied();
 return read(tx,{customerAccountId:accounts[0].id,organizationId:actor.organizationId,userId:actor.userId},grants.map(grant=>grant.key));
 },{isolationLevel:"RepeatableRead"});
}
