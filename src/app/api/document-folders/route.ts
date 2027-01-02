import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { FolderHierarchyService, FolderValidationError } from "@/lib/folders/service";
import {folderFilingInput,folderPlacementInput} from "@/lib/folders/filing";
import { PrismaFolderStore } from "@/lib/folders/prisma-store";

export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",Vary:"Cookie"};
const uuid = z.string().uuid();
const command = z.discriminatedUnion("operation", [
  z.object({ operation:z.literal("ENSURE_LABORATORY_FOLDERS") }).strict(),
  z.object({ operation: z.literal("CREATE_FOLDER"), parentFolderId: uuid.nullable(), name: z.string().max(120) }).strict(),
  z.object({ operation: z.literal("RENAME_FOLDER"), folderId: uuid, name: z.string().max(120) }).strict(),
  z.object({ operation: z.literal("MOVE_FOLDER"), folderId: uuid, parentFolderId: uuid.nullable() }).strict(),
  z.object({ operation: z.literal("DELETE_FOLDER"), folderId: uuid }).strict(),
  z.object({ operation: z.literal("PLACE_DOCUMENT"), documentId: uuid, folderId: uuid.nullable() }).strict(),
  folderPlacementInput,
]);
const service = new FolderHierarchyService(new PrismaFolderStore());
const response=(data:unknown,status=200)=>NextResponse.json({data},{status,headers});
const fail=(error:string,status:number)=>NextResponse.json({error},{status,headers});
function failure(error:unknown,mutation=false){
  if(error instanceof AuthenticationRequiredError)return fail("Authentication required",401);
  if(error instanceof z.ZodError)return fail("Invalid folder request",422);
  if(error instanceof FolderValidationError)return fail(error.message,409);
  if(error instanceof Error&&error.message==="Access denied")return fail("Access denied",403);
  return fail(mutation?"Folder change could not be completed":"Unable to load document folders",mutation?409:500);
}
export async function GET(request:NextRequest){
  try{
    const context=await authenticateRequest(request),query=request.nextUrl.searchParams;
    if(new Set(query.keys()).size!==query.size)return fail("Invalid folder request",422);
    if(query.get("view")==="placement"){
      const input=z.object({view:z.literal("placement"),documentId:uuid}).strict().parse(Object.fromEntries(query));
      return response(await service.placement(context,context.organizationId,input.documentId.toLowerCase()));
    }
    if(query.get("view")==="filing"){
      const {view,...filters}=Object.fromEntries(query);
      if(view!=="filing")return fail("Invalid folder request",422);
      return response(await service.filingPage(context,context.organizationId,folderFilingInput.parse(filters)));
    }
    const input=z.object({view:z.literal("tree").optional()}).strict().parse(Object.fromEntries(query));
    return response(input.view==="tree"?await service.tree(context,context.organizationId):await service.list(context,context.organizationId));
  }catch(error){return failure(error);}
}
export async function POST(request:NextRequest){
  try{
    const context=await authenticateRequest(request);
    if(!isSameOriginBrowserMutation(request))return fail("Invalid request origin",403);
    if(request.nextUrl.searchParams.size)return fail("Invalid folder request",422);
    const input=command.parse(await request.json().catch(()=>null)),organizationId=context.organizationId;
    if(input.operation==="PLACE_DOCUMENTS")return response(await service.placeDocuments(context,{organizationId,documents:input.documents,folderId:input.folderId,reason:input.reason}));
    if(input.operation==="ENSURE_LABORATORY_FOLDERS")return response(await service.ensureLaboratoryFolders(context,organizationId));
    if(input.operation==="CREATE_FOLDER")return response(await service.create(context,{organizationId,parentFolderId:input.parentFolderId,name:input.name}),201);
    if(input.operation==="RENAME_FOLDER")await service.rename(context,{organizationId,folderId:input.folderId,name:input.name});
    else if(input.operation==="MOVE_FOLDER")await service.move(context,{organizationId,folderId:input.folderId,parentFolderId:input.parentFolderId});
    else if(input.operation==="DELETE_FOLDER"){await service.delete(context,{organizationId,folderId:input.folderId});return response({deleted:true});}
    else await service.place(context,{organizationId,documentId:input.documentId,folderId:input.folderId});
    return response({updated:true});
  }catch(error){return failure(error,true);}
}
