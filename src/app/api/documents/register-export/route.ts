import { type NextRequest,NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest,AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { documentLibraryScope,validFolderScope } from "@/lib/documents/library-scope";
import { DocumentRegisterError,exportDocumentRegister } from "@/lib/documents/register-export";

const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",Vary:"Cookie"};
const fail=(error:string,status:number)=>NextResponse.json({error},{status,headers});
export async function GET(request:NextRequest){
  try{
    const context=await authenticateRequest(request),params=request.nextUrl.searchParams;
    if(new Set(params.keys()).size!==params.size)return fail("Invalid register filters",422);
    const scope=documentLibraryScope.strict().refine(validFolderScope).parse(Object.fromEntries(params));
    const result=await exportDocumentRegister(context,{organizationId:context.organizationId,scope});
    return new NextResponse(result.csv,{headers:{...headers,"Content-Type":"text/csv; charset=utf-8",
      "Content-Disposition":'attachment; filename="trace-qms-document-register.csv"',
      "X-Content-SHA256":result.sha256,"X-Register-Row-Count":String(result.rowCount)}});
  }catch(error){
    if(error instanceof AuthenticationRequiredError)return fail("Authentication required",401);
    if(error instanceof z.ZodError)return fail("Invalid register filters",422);
    if(error instanceof Error&&error.message==="Access denied")return fail("Access denied",403);
    if(error instanceof DocumentRegisterError)return fail(error.message,409);
    return fail("Document register could not be exported",500);
  }
}
