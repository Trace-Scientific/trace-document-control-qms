import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { respondCustomerAccountError } from "@/lib/platform/customer-account-api";
import { CustomerAccountService } from "@/lib/platform/customer-accounts";

const schema=z.object({
  loginCode:z.string().regex(/^[a-z0-9][a-z0-9-]{2,62}$/),
  expectedLockVersion:z.number().int().nonnegative(),
  reason:z.string().trim().min(1).max(1000),
  confirmation:z.literal("CREATE_INACTIVE_TENANT"),
});
export async function POST(request:NextRequest,{params}:{params:Promise<{customerAccountId:string}>}){
  try{
    const context=await authenticatePlatformRequest(request);
    const customerAccountId=z.string().uuid().parse((await params).customerAccountId);
    const input=schema.parse(await request.json());
    const data=await new CustomerAccountService().provisionInactiveOrganization(context,{customerAccountId,...input});
    return NextResponse.json({data},{status:201});
  }catch(error){return respondCustomerAccountError(error);}
}
