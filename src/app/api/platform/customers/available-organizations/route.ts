import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { requirePlatformAuthorization } from "@/lib/platform/authorization";
import { respondCustomerAccountError } from "@/lib/platform/customer-account-api";

export async function GET(request: NextRequest) {
  try {
    const context = await authenticatePlatformRequest(request);
    requirePlatformAuthorization(context, { permission: "platform.organization.manage" });
    const data = await db.$queryRaw<Array<{id:string;displayName:string;loginCode:string}>>(Prisma.sql`
      SELECT o."id", o."displayName", o."loginCode"
      FROM "Organization" o
      WHERE o."active" = TRUE AND NOT EXISTS (
        SELECT 1 FROM "CustomerAccount" c WHERE c."organizationId" = o."id"
      )
      ORDER BY o."displayName", o."id"
    `);
    return NextResponse.json({ data }, {headers:{"Cache-Control":"no-store"}});
  } catch (error) {
    return respondCustomerAccountError(error);
  }
}
