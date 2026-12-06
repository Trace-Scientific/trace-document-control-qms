import { Prisma } from "@prisma/client";
import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { createAdministratorEnrollmentToken } from "./administrator-enrollment-token";

export async function issueAdministratorEnrollment(context:PlatformAuthorizationContext,input:{
  customerAccountId:string;expectedLockVersion:number;email:string;firstName:string;lastName:string;reason:string;replaceOutstanding:boolean;expectedInvitationId:string|null;
}){
  requirePlatformAuthorization(context,{permission:"platform.organization.manage"});
  const email=input.email.trim().toLowerCase(),firstName=input.firstName.trim(),lastName=input.lastName.trim(),reason=input.reason.trim();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>320||!firstName||firstName.length>120||!lastName||lastName.length>120||!reason||reason.length>1000)throw new Error("Invalid administrator enrollment details");
  return db.$transaction(async tx=>{
    const accounts=await tx.$queryRaw<Array<{id:string;organizationId:string|null;status:string;lockVersion:number}>>(Prisma.sql`
      SELECT "id","organizationId","status"::text AS "status","lockVersion" FROM "CustomerAccount"
      WHERE "id"=${input.customerAccountId}::uuid FOR UPDATE
    `);
    const account=accounts[0];
    if(!account||!account.organizationId||account.lockVersion!==input.expectedLockVersion||!["PROSPECT","ONBOARDING"].includes(account.status))throw new Error("Customer account is not eligible or has changed");
    const organizations=await tx.$queryRaw<Array<{id:string;active:boolean}>>(Prisma.sql`
      SELECT "id","active" FROM "Organization" WHERE "id"=${account.organizationId}::uuid FOR UPDATE
    `);
    if(organizations.length!==1||organizations[0].active)throw new Error("Enrollment requires an inactive organization");
    if(await tx.user.count({where:{organizationId:account.organizationId}})||await tx.credential.count({where:{organizationId:account.organizationId}}))throw new Error("First administrator enrollment requires an empty organization");
    const open=await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`
      SELECT "id" FROM "AdministratorEnrollment" WHERE "organizationId"=${account.organizationId}::uuid AND "consumedAt" IS NULL AND "revokedAt" IS NULL FOR UPDATE
    `);
    if((open[0]?.id??null)!==input.expectedInvitationId)throw new Error("Invitation history has changed; refresh before issuing");
    if(open.length&&!input.replaceOutstanding)throw new Error("An outstanding invitation exists; explicit replacement is required");
    if(open.length)await tx.$executeRaw(Prisma.sql`
      UPDATE "AdministratorEnrollment" SET "revokedAt"=CURRENT_TIMESTAMP WHERE "organizationId"=${account.organizationId}::uuid AND "consumedAt" IS NULL AND "revokedAt" IS NULL
    `);
    const invitation=createAdministratorEnrollmentToken();
    const rows=await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`
      INSERT INTO "AdministratorEnrollment" ("customerAccountId","organizationId","email","firstName","lastName","tokenHash","expiresAt")
      VALUES (${account.id}::uuid,${account.organizationId}::uuid,${email},${firstName},${lastName},${invitation.tokenHash},${invitation.expiresAt}) RETURNING "id"
    `);
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "PlatformAuditEvent" ("id","actorIdentityId","actorMembershipId","action","entityType","entityId","entityVersion","reason","metadata")
      VALUES (gen_random_uuid(),${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,'administrator_enrollment.issued','AdministratorEnrollment',${rows[0].id}::uuid,'1',${reason},${JSON.stringify({customerAccountId:account.id,organizationId:account.organizationId,email,replacedInvitationIds:open.map(row=>row.id)})}::jsonb)
    `);
    // Server-only delivery contract. Never serialize the raw token to a platform UI.
    return {id:rows[0].id,email,token:invitation.token,expiresAt:invitation.expiresAt};
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
}

export async function revokeAdministratorEnrollment(context:PlatformAuthorizationContext,input:{customerAccountId:string;invitationId:string;reason:string}){
  requirePlatformAuthorization(context,{permission:"platform.organization.manage"});
  const reason=input.reason.trim();
  if(!reason||reason.length>1000)throw new Error("A revocation reason is required");
  return db.$transaction(async tx=>{
    const accounts=await tx.$queryRaw<Array<{organizationId:string|null}>>(Prisma.sql`
      SELECT "organizationId" FROM "CustomerAccount" WHERE "id"=${input.customerAccountId}::uuid FOR UPDATE
    `);
    const organizationId=accounts[0]?.organizationId;
    if(!organizationId)throw new Error("Customer organization not found");
    const rows=await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`
      UPDATE "AdministratorEnrollment" SET "revokedAt"=CURRENT_TIMESTAMP
      WHERE "id"=${input.invitationId}::uuid AND "customerAccountId"=${input.customerAccountId}::uuid
        AND "organizationId"=${organizationId}::uuid AND "consumedAt" IS NULL AND "revokedAt" IS NULL
      RETURNING "id"
    `);
    if(rows.length!==1)throw new Error("Invitation is not eligible for revocation");
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "PlatformAuditEvent" ("id","actorIdentityId","actorMembershipId","action","entityType","entityId","entityVersion","reason","metadata")
      VALUES (gen_random_uuid(),${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,'administrator_enrollment.revoked','AdministratorEnrollment',${rows[0].id}::uuid,'2',${reason},${JSON.stringify({customerAccountId:input.customerAccountId,organizationId})}::jsonb)
    `);
    return {id:rows[0].id,status:"REVOKED" as const};
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
}
