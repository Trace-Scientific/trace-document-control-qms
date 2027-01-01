import { NextRequest,NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest,AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { DocumentCursorError,DocumentQueryService } from "@/lib/documents/query";
import { PrismaDocumentQueryStore } from "@/lib/documents/query-store";
const status=z.enum(["DRAFT","IN_REVIEW","APPROVED","EFFECTIVE","SUPERSEDED","RETIRED"]),uuid=z.string().uuid();
const input=z.object({
  query:z.string().max(100).optional(),status:status.optional(),folderId:z.union([uuid,z.literal("unfiled")]).optional(),
  documentId:uuid.optional(),attachment:z.literal("unbound").optional(),
  limit:z.coerce.number().int().min(1).max(100).default(25),cursor:z.string().max(500).optional(),
}).strict().refine(v=>v.attachment!=="unbound"||v.status==="DRAFT");
const service=new DocumentQueryService(new PrismaDocumentQueryStore());
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",Vary:"Cookie"};
const fail=(error:string,status:number)=>NextResponse.json({error},{status,headers});
export async function GET(request:NextRequest){
  try{
    const context=await authenticateRequest(request),params=request.nextUrl.searchParams;
    if(new Set(params.keys()).size!==params.size)return fail("The document query is invalid",422);
    const filters=input.parse(Object.fromEntries(params));
    return NextResponse.json({data:await service.list(context,{organizationId:context.organizationId,...filters})},{headers});
  }catch(error){
    if(error instanceof AuthenticationRequiredError)return fail("Authentication required",401);
    if(error instanceof z.ZodError||error instanceof DocumentCursorError)return fail("The document query is invalid",422);
    if(error instanceof Error&&error.message==="Access denied")return fail("Access denied",403);
    return fail("Unable to list documents",500);
  }
}
