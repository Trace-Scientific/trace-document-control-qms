import type { NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import { authenticateRequest } from "../security/authenticated-request";
import type { AuthorizationContext } from "../security/authorization";
import { db } from "../db";

export type ClientBillingPermission="billing.read"|"billing.contacts.manage"|"billing.payment.manage";
const billingPermissions: readonly ClientBillingPermission[] = ["billing.read", "billing.contacts.manage", "billing.payment.manage"];
type BillingScope = { customerAccountId: string; organizationId: string; userId: string };
export class ClientBillingAccessDenied extends Error {
 constructor(){super("Billing access denied");this.name="ClientBillingAccessDenied";}
}
export function withClientBillingScope<T>(request:NextRequest,permission:ClientBillingPermission,read:(tx:Prisma.TransactionClient,scope:BillingScope)=>Promise<T>):Promise<T>{
 return withBillingGrants(request, [permission], (tx, scope) => read(tx, scope));
}

export function getClientBillingPermissions(request: NextRequest) {
 return withBillingGrants(request, billingPermissions, (_tx, _scope, grants) => Promise.resolve(grants));
}

async function withBillingGrants<T>(request: NextRequest, permissions: readonly ClientBillingPermission[],
 read: (tx: Prisma.TransactionClient, scope: BillingScope, grants: ClientBillingPermission[]) => Promise<T>): Promise<T> {
 const actor:AuthorizationContext=await authenticateRequest(request,"LABORATORY");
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
