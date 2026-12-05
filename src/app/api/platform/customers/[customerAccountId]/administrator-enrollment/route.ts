import { NextRequest,NextResponse } from "next/server";
import { z } from "zod";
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
