import { NextResponse,type NextRequest } from "next/server";
import { ZodError } from "zod";
import { getClientBillingStatement,statementInput } from "@/lib/billing/client-statement";
import { ClientBillingAccessDenied } from "@/lib/billing/client-authorization";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";
export const dynamic="force-dynamic";
export async function GET(request:NextRequest) {
  const headers={"Cache-Control":"private, no-store"};
  try {
    const params=request.nextUrl.searchParams;
    if(new Set(params.keys()).size!==params.size)return NextResponse.json({error:"Invalid statement date range or currency"},{status:400,headers});
    const input=statementInput.parse(Object.fromEntries(params));
    return NextResponse.json({data:await getClientBillingStatement(request,input)},{headers});
  } catch(error) {
    if(error instanceof AuthenticationRequiredError)return NextResponse.json({error:"Authentication required"},{status:401,headers});
    if(error instanceof ClientBillingAccessDenied)return NextResponse.json({error:"Billing access denied"},{status:403,headers});
    if(error instanceof ZodError)return NextResponse.json({error:"Invalid statement date range or currency"},{status:400,headers});
    return NextResponse.json({error:"Billing statement unavailable"},{status:500,headers});
  }
}
