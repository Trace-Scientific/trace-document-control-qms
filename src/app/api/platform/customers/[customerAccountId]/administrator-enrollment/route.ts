import { NextRequest,NextResponse } from "next/server";
import { z } from "zod";
import { configuredEnrollmentDelivery } from "@/lib/platform/administrator-enrollment-delivery";
import { issueAdministratorEnrollment, revokeAdministratorEnrollment } from "@/lib/platform/administrator-enrollment";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { respondCustomerAccountError } from "@/lib/platform/customer-account-api";
import { requirePlatformAuthorization } from "@/lib/platform/authorization";

export async function GET(request:NextRequest,{params}:{params:Promise<{customerAccountId:string}>}){
  try{
    const context=await authenticatePlatformRequest(request);
    requirePlatformAuthorization(context,{permission:"platform.organization.manage"});
    const id=z.string().uuid().parse((await params).customerAccountId);
    const data=await db.$queryRaw(Prisma.sql`
      SELECT e."id",e."email",e."firstName",e."lastName",e."issuedAt",e."expiresAt",e."consumedAt",e."revokedAt",
        CASE WHEN e."consumedAt" IS NOT NULL THEN 'COMPLETED'
             WHEN e."revokedAt" IS NOT NULL THEN 'REVOKED'
             WHEN e."expiresAt" <= CURRENT_TIMESTAMP THEN 'EXPIRED'
             ELSE 'PENDING' END AS "status"
      FROM "AdministratorEnrollment" e
      JOIN "CustomerAccount" c ON c."id"=e."customerAccountId" AND c."organizationId"=e."organizationId"
      WHERE c."id"=${id}::uuid
      ORDER BY e."issuedAt" DESC,e."id" DESC LIMIT 20
    `);
    return NextResponse.json({data},{headers:{"Cache-Control":"no-store"}});
  }catch(error){return respondCustomerAccountError(error);}
}

const revokeSchema=z.object({invitationId:z.string().uuid(),reason:z.string().trim().min(1).max(1000),confirmation:z.literal("REVOKE_INVITATION")}).strict();
export async function PATCH(request:NextRequest,{params}:{params:Promise<{customerAccountId:string}>}){
  try{
    const context=await authenticatePlatformRequest(request);
    requirePlatformAuthorization(context,{permission:"platform.organization.manage"});
    const customerAccountId=z.string().uuid().parse((await params).customerAccountId);
    const input=revokeSchema.parse(await request.json());
    const data=await revokeAdministratorEnrollment(context,{customerAccountId,invitationId:input.invitationId,reason:input.reason});
    return NextResponse.json({data},{headers:{"Cache-Control":"no-store"}});
  }catch(error){return respondCustomerAccountError(error);}
}

const issueSchema=z.object({expectedLockVersion:z.number().int().nonnegative(),email:z.string().trim().email().max(320),firstName:z.string().trim().min(1).max(120),lastName:z.string().trim().min(1).max(120),reason:z.string().trim().min(1).max(1000),replaceOutstanding:z.boolean(),expectedInvitationId:z.string().uuid().nullable(),confirmation:z.literal("SEND_ADMINISTRATOR_INVITATION")}).strict();
export async function POST(request:NextRequest,{params}:{params:Promise<{customerAccountId:string}>}){
  const headers={"Cache-Control":"no-store"};
  try{
    const context=await authenticatePlatformRequest(request);
    requirePlatformAuthorization(context,{permission:"platform.organization.manage"});
    const customerAccountId=z.string().uuid().parse((await params).customerAccountId);
    const input=issueSchema.parse(await request.json());
    const delivery=configuredEnrollmentDelivery(process.env);
    if(!delivery||!delivery.permits(input.email))return NextResponse.json({error:"Invitation delivery is unavailable for this recipient."},{status:503,headers});
    const invitation=await issueAdministratorEnrollment(context,{...input,customerAccountId});
    try{
      await delivery.send(invitation);
    }catch{
      try{
        await revokeAdministratorEnrollment(context,{customerAccountId,invitationId:invitation.id,reason:"Automatic revocation following failed or uncertain email delivery."});
        return NextResponse.json({error:"Email delivery could not be confirmed. The new invitation was revoked.",data:{id:invitation.id,status:"REVOKED",delivery:"UNCONFIRMED"}},{status:502,headers});
      }catch{
        return NextResponse.json({error:"Email delivery and automatic revocation could not be confirmed. Refresh history and resolve the invitation before retrying.",data:{id:invitation.id,delivery:"UNCONFIRMED"}},{status:502,headers});
      }
    }
    return NextResponse.json({data:{id:invitation.id,expiresAt:invitation.expiresAt,delivery:"ACCEPTED_BY_PROVIDER"}},{status:201,headers});
  }catch(error){return respondCustomerAccountError(error);}
}
