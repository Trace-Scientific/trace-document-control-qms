import { Prisma } from "@prisma/client";
import { randomBytes, scryptSync } from "node:crypto";
import { db } from "../db";
import { hashAdministratorEnrollmentToken,isAdministratorEnrollmentToken } from "./administrator-enrollment-token";

// Enrollment assigns a tenant role. Commercial entitlements still filter its
// module permissions when the administrator signs in and opens a workspace.
const permissions = [
  "administration.manage", "audit.read",
  "document.read", "document.create", "document.revise", "document.submit", "document.review",
  "document.review.complete", "document.review.manage", "document.approve", "document.make_effective",
  "document.retire", "document.distribute", "document.acknowledge", "document.export", "document.delete",
  "record.read", "record.create", "record.archive", "record.export",
  "personnel.read", "personnel.manage", "training.read", "training.manage",
  "quality_event.read", "quality_event.manage", "qa.read", "qa.manage",
  "management_review.read", "management_review.manage",
  "equipment.read", "equipment.manage", "inventory.read", "inventory.manage", "lab_test.read", "lab_test.manage",
  "notification.manage", "report.read", "report.manage", "report.export", "integration.manage",
];

export async function redeemAdministratorEnrollment(token:string,password:string):Promise<boolean>{
  if(!isAdministratorEnrollmentToken(token)||password.length<12||password.length>256)return false;
  const digest=hashAdministratorEnrollmentToken(token);
  const salt=randomBytes(16);
  const passwordHash=["scrypt",16384,8,1,salt.toString("base64url"),scryptSync(password,salt,64,{N:16384,r:8,p:1,maxmem:64*1024*1024}).toString("base64url")].join("$");
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await db.$transaction(async tx=>{
        const candidates=await tx.$queryRaw<Array<{customerAccountId:string;organizationId:string}>>(Prisma.sql`
          SELECT "customerAccountId","organizationId" FROM "AdministratorEnrollment" WHERE "tokenHash"=${digest}
        `);
        if(candidates.length!==1)return false;
        const candidate=candidates[0];
        const accounts=await tx.$queryRaw<Array<{organizationId:string|null;status:string}>>(Prisma.sql`
          SELECT "organizationId","status"::text AS "status" FROM "CustomerAccount" WHERE "id"=${candidate.customerAccountId}::uuid FOR UPDATE
        `);
        if(accounts.length!==1||accounts[0].organizationId!==candidate.organizationId||!["PROSPECT","ONBOARDING"].includes(accounts[0].status))return false;
        const organizations=await tx.$queryRaw<Array<{active:boolean}>>(Prisma.sql`
          SELECT "active" FROM "Organization" WHERE "id"=${candidate.organizationId}::uuid FOR UPDATE
        `);
        if(organizations.length!==1||organizations[0].active)return false;
        if(await tx.user.count({where:{organizationId:candidate.organizationId}})||await tx.credential.count({where:{organizationId:candidate.organizationId}}))return false;
        const rows=await tx.$queryRaw<Array<{id:string;email:string;firstName:string;lastName:string}>>(Prisma.sql`
          UPDATE "AdministratorEnrollment" SET "consumedAt"=CURRENT_TIMESTAMP
          WHERE "tokenHash"=${digest} AND "customerAccountId"=${candidate.customerAccountId}::uuid
            AND "organizationId"=${candidate.organizationId}::uuid AND "consumedAt" IS NULL AND "revokedAt" IS NULL AND "expiresAt">CURRENT_TIMESTAMP
          RETURNING "id","email","firstName","lastName"
        `);
        if(rows.length!==1)return false;
        const invitation=rows[0],organizationId=candidate.organizationId;
        const user=await tx.user.create({data:{organizationId,email:invitation.email,firstName:invitation.firstName,lastName:invitation.lastName,status:"ACTIVE"}});
        await tx.$executeRaw`
          UPDATE "User" SET "commercialLicenseClass" = 'FULL'
          WHERE "id" = ${user.id}::uuid AND "organizationId" = ${organizationId}::uuid
        `;
        await tx.credential.create({data:{organizationId,userId:user.id,passwordHash}});
        const role=await tx.role.create({data:{organizationId,name:"System Administrator",description:"Initial controlled administrator",systemRole:true}});
        // The permission catalog is shared across laboratories.
        await tx.permission.createMany({data:permissions.map(key=>({key})),skipDuplicates:true});
        const grants=await tx.permission.findMany({where:{key:{in:permissions}},select:{id:true}});
        await tx.rolePermission.createMany({data:grants.map(permission=>({roleId:role.id,permissionId:permission.id}))});
        await tx.userRole.create({data:{organizationId,userId:user.id,roleId:role.id,assignedBy:user.id}});
        await tx.auditEvent.create({data:{organizationId,actorUserId:user.id,action:"BOOTSTRAP_ADMIN_CREATED",entityType:"User",entityId:user.id,reason:"Controlled first-administrator enrollment",metadata:{enrollmentId:invitation.id,role:role.name,licenseClass:"FULL"}}});
        return true;
      },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        // Raw SQL calls wrap PostgreSQL serialization failures in P2010.
        if (error.code === "P2034" || (error.code === "P2010" && error.meta?.code === "40001")) continue;
        if (error.code === "P2002") return false;
      }
      throw error;
    }
  }
  return false;
}
