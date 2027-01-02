import {NextRequest,NextResponse} from "next/server";
import {z} from "zod";
import {authenticateRequest,AuthenticationRequiredError} from "@/lib/security/authenticated-request";
import {isSameOriginBrowserMutation} from "@/lib/security/browser-mutation-origin";
import {reportSourceKeys} from "@/lib/reporting/report-source-catalog";
import {allowedReportSources} from "@/lib/reporting/report-source-access";
import {requireAuthorization} from "@/lib/security/authorization";
import {ReportingError,ReportingService} from "@/lib/reporting/reporting";

const service=new ReportingService();
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",Vary:"Cookie"};
export const dynamic="force-dynamic";
const filters=z.object({savedViewsFor:z.string().uuid().optional(),reportDefinitionId:z.string().uuid().optional(),catalog:z.literal("1").optional()}).strict().refine(v=>[v.savedViewsFor,v.reportDefinitionId,v.catalog].filter(Boolean).length<=1);
const commands=z.discriminatedUnion("operation",[
  z.object({operation:z.literal("create-definition"),code:z.string().trim().min(1).max(80),name:z.string().trim().min(1).max(240),
    description:z.string().trim().max(2000).nullish(),sourceKey:z.enum(reportSourceKeys)}).strict(),
  z.object({operation:z.literal("ensure-standard-definition"),sourceKey:z.enum(reportSourceKeys)}).strict(),
  z.object({operation:z.literal("save-view"),reportDefinitionId:z.string().uuid(),name:z.string().trim().min(1).max(200),parameters:z.unknown().optional()}).strict(),
  z.object({operation:z.literal("delete-view"),savedViewId:z.string().uuid()}).strict(),
  z.object({operation:z.literal("execute"),reportDefinitionId:z.string().uuid(),parameters:z.unknown().optional(),savedViewId:z.string().uuid().nullish()}).strict(),
]);
function failure(error:unknown){
  if(error instanceof AuthenticationRequiredError)return NextResponse.json({error:"Authentication required"},{status:401,headers});
  if(error instanceof z.ZodError)return NextResponse.json({error:"Invalid reporting request"},{status:422,headers});
  if(error instanceof ReportingError)return NextResponse.json({error:error.message},{status:400,headers});
  if(error instanceof Error&&error.message==="Access denied")return NextResponse.json({error:"Access denied"},{status:403,headers});
  return NextResponse.json({error:"Reporting operation failed"},{status:500,headers});
}
export async function GET(request:NextRequest){
  try{
    const context=await authenticateRequest(request),params=request.nextUrl.searchParams;
    if(new Set(params.keys()).size!==params.size)return NextResponse.json({error:"Invalid reporting request"},{status:422,headers});
    const {savedViewsFor,reportDefinitionId,catalog}=filters.parse(Object.fromEntries(params));
    if(catalog){requireAuthorization(context,{organizationId:context.organizationId,permission:"report.read"});return NextResponse.json({data:allowedReportSources(context)},{headers});}
    const data=savedViewsFor?await service.listSavedViews(context,context.organizationId,savedViewsFor):
      reportDefinitionId?await service.listExecutions(context,context.organizationId,reportDefinitionId):await service.listDefinitions(context,context.organizationId);
    return NextResponse.json({data},{headers});
  }catch(error){return failure(error);}
}
export async function POST(request:NextRequest){
  try{
    const context=await authenticateRequest(request);
    if(!isSameOriginBrowserMutation(request))return NextResponse.json({error:"Invalid request origin"},{status:403,headers});
    if(request.nextUrl.searchParams.size)return NextResponse.json({error:"Invalid reporting request"},{status:422,headers});
    const body=commands.parse(await request.json().catch(()=>null));
    const scoped={organizationId:context.organizationId};
    const data=body.operation==="create-definition"?await service.createDefinition(context,{...body,...scoped}):
      body.operation==="ensure-standard-definition"?await service.ensureStandardDefinition(context,{...body,...scoped}):
      body.operation==="save-view"?await service.saveView(context,{...body,...scoped}):
      body.operation==="delete-view"?await service.deleteSavedView(context,{...body,...scoped}):
      await service.execute(context,{...body,...scoped});
    return NextResponse.json({data},{headers});
  }catch(error){return failure(error);}
}
