import {NextRequest,NextResponse} from "next/server";
import {z} from "zod";
import {authenticateRequest,AuthenticationRequiredError} from "@/lib/security/authenticated-request";
import {readReportHistory,reportHistoryPage} from "@/lib/reporting/report-history";

export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",Vary:"Cookie"};
export async function GET(request:NextRequest){
  try{
    const context=await authenticateRequest(request),params=request.nextUrl.searchParams;
    if(new Set(params.keys()).size!==params.size)return NextResponse.json({error:"Invalid report history filters"},{status:422,headers});
    return NextResponse.json({data:await readReportHistory(context,reportHistoryPage.parse(Object.fromEntries(params)))},{headers});
  }catch(error){
    if(error instanceof AuthenticationRequiredError)return NextResponse.json({error:"Authentication required"},{status:401,headers});
    if(error instanceof z.ZodError)return NextResponse.json({error:"Invalid report history filters"},{status:422,headers});
    if(error instanceof Error&&error.message==="Access denied")return NextResponse.json({error:"Access denied"},{status:403,headers});
    return NextResponse.json({error:"Report history unavailable"},{status:500,headers});
  }
}
