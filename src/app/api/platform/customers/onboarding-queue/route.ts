import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { respondCustomerAccountError } from "@/lib/platform/customer-account-api";
import { CustomerAccountService } from "@/lib/platform/customer-accounts";
import { onboardingSteps } from "@/lib/platform/customer-onboarding-readiness";

const filterSchema=z.object({
  search:z.string().trim().max(240).default(""),
  status:z.enum(["ALL","PROSPECT","ONBOARDING","ACTIVE"]).default("ALL"),
  step:z.enum(["ALL","ATTENTION",...onboardingSteps]).default("ATTENTION"),
  page:z.coerce.number().int().min(1).max(40).default(1),
});
const service=new CustomerAccountService();

export async function GET(request:NextRequest){
  try{
    const context=await authenticatePlatformRequest(request);
    const filter=filterSchema.parse(Object.fromEntries(request.nextUrl.searchParams));
    return NextResponse.json({data:await service.getOnboardingQueue(context,filter)},
      {headers:{"Cache-Control":"private, no-store"}});
  }catch(error){return respondCustomerAccountError(error);}
}
