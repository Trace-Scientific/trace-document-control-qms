import {NextRequest,NextResponse} from "next/server";
import {authenticateRequest,AuthenticationRequiredError} from "@/lib/security/authenticated-request";
import {readTrainingAssignmentSummary} from "@/lib/training/assignment-summary";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",Vary:"Cookie"};
export async function GET(request:NextRequest){
  try{
    const context=await authenticateRequest(request);
    if(request.nextUrl.searchParams.size)return NextResponse.json({error:"Unexpected training summary filter"},{status:422,headers});
    return NextResponse.json({data:await readTrainingAssignmentSummary(context)},{headers});
  }catch(error){
    if(error instanceof AuthenticationRequiredError)return NextResponse.json({error:"Authentication required"},{status:401,headers});
    if(error instanceof Error&&error.message==="Access denied")return NextResponse.json({error:"Access denied"},{status:403,headers});
    return NextResponse.json({error:"Training assignment summary unavailable"},{status:500,headers});
  }
}
