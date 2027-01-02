import {NextRequest,NextResponse} from "next/server";
import {z} from "zod";
import {authenticateRequest,AuthenticationRequiredError} from "@/lib/security/authenticated-request";
import {isSameOriginBrowserMutation} from "@/lib/security/browser-mutation-origin";
import {equipmentPageInput,equipmentExportInput} from "@/lib/equipment/register-scope";
import {readEquipmentRegister,exportEquipmentRegister,EquipmentRegisterExportLimit} from "@/lib/equipment/register-store";
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",Vary:"Cookie"};
export const dynamic="force-dynamic";
function failure(e:unknown){
 if(e instanceof AuthenticationRequiredError)return NextResponse.json({error:"Authentication required"},{status:401,headers});
 if(e instanceof z.ZodError)return NextResponse.json({error:"Invalid equipment register filters or export reason"},{status:422,headers});
 if(e instanceof EquipmentRegisterExportLimit)return NextResponse.json({error:e.message},{status:422,headers});
 if(e instanceof Error&&e.message==="Access denied")return NextResponse.json({error:"Access denied"},{status:403,headers});
 return NextResponse.json({error:"Equipment register unavailable"},{status:500,headers});
}
export async function GET(req:NextRequest){try{
 const context=await authenticateRequest(req),params=req.nextUrl.searchParams;
 if([...params.keys()].some(k=>params.getAll(k).length!==1))return NextResponse.json({error:"Duplicate filter"},{status:422,headers});
 return NextResponse.json({data:await readEquipmentRegister(context,equipmentPageInput.parse(Object.fromEntries(params)))},{headers});
}catch(e){return failure(e);}}
export async function POST(req:NextRequest){try{
 const context=await authenticateRequest(req);
 if(!isSameOriginBrowserMutation(req)||!req.headers.get("content-type")?.toLowerCase().startsWith("application/json"))return NextResponse.json({error:"Invalid request origin"},{status:403,headers});
 if(req.nextUrl.searchParams.size)return NextResponse.json({error:"Unexpected query filters"},{status:422,headers});
 const result=await exportEquipmentRegister(context,equipmentExportInput.parse(await req.json().catch(()=>null)));
 return new NextResponse(result.csv,{headers:{...headers,"Content-Type":"text/csv; charset=utf-8","Content-Disposition":'attachment; filename="trace-qms-equipment-register.csv"',"X-Content-SHA256":result.sha256,"X-Equipment-Register-Scope-SHA256":result.scopeSha256}});
}catch(e){return failure(e);}}
