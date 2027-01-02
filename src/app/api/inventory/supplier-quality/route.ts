import { NextRequest,NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest,AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { listSupplierQuality,recordSupplierQualification,SupplierQualificationError } from "@/lib/inventory/supplier-quality";
import { reviseSupplierAssignment,supplierAssignmentInput,SupplierAssignmentError } from "@/lib/inventory/supplier-qualification-assignment";
import { supplierQualityQueues } from "@/lib/inventory/supplier-quality-register";
import { ProcurementService } from "@/lib/inventory/procurement";
import { InventoryValidationError } from "@/lib/inventory/inventory";
import { requireAuthorization } from "@/lib/security/authorization";
const body=z.discriminatedUnion("operation",[
  supplierAssignmentInput.extend({operation:z.literal("ASSIGN")}),
  z.object({operation:z.literal("ASSESS"),supplierId:z.uuid(),expectedRevision:z.number().int().nonnegative(),
    disposition:z.enum(["QUALIFIED","CONDITIONAL","NOT_QUALIFIED"]),evidence:z.string().trim().min(1).max(2000),reviewDueOn:z.iso.date()}).strict(),
  z.object({operation:z.literal("REGISTER"),supplierNumber:z.string().trim().min(1).max(80),name:z.string().trim().min(1).max(240)}).strict(),
]);
const reply=(data:object,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store",Vary:"Cookie"}});
function fail(error:unknown){
  if(error instanceof AuthenticationRequiredError)return reply({error:"Authentication required"},401);
  if(error instanceof z.ZodError)return reply({error:"Invalid supplier request"},422);
  if(error instanceof SupplierAssignmentError||error instanceof SupplierQualificationError||error instanceof InventoryValidationError)return reply({error:error.message},409);
  if(error instanceof Error&&error.message==="Access denied")return reply({error:"Access denied"},403);
  return reply({error:"Unable to process supplier quality record"},500);
}
export async function GET(request:NextRequest){
  try{
    const context=await authenticateRequest(request),p=request.nextUrl.searchParams;
    const input=z.object({query:z.string().trim().max(120).default(""),supplierId:z.uuid().optional(),
      page:z.coerce.number().int().min(1).max(10000).default(1),queue:z.enum(supplierQualityQueues).default("ALL")}).strict().parse(Object.fromEntries(p));
    if([...p.keys()].some(key=>p.getAll(key).length!==1))return reply({error:"Duplicate supplier register filter"},422);
    return reply({data:await listSupplierQuality(context,input.query,input.supplierId,input.page,input.queue)});
  }catch(error){return fail(error);}
}
export async function POST(request:NextRequest){
  try{
    if(!isSameOriginBrowserMutation(request))return reply({error:"Invalid request origin"},403);
    if(request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")return reply({error:"JSON required"},415);
    const context=await authenticateRequest(request),input=body.parse(await request.json().catch(()=>null));
    requireAuthorization(context,{organizationId:context.organizationId,permission:"procurement.read"});
    if(input.operation==="ASSIGN")requireAuthorization(context,{organizationId:context.organizationId,permission:"procurement.manage"});
    const result=input.operation==="ASSIGN"?await reviseSupplierAssignment(context,{supplierId:input.supplierId,ownerUserId:input.ownerUserId,expectedVersion:input.expectedVersion,reason:input.reason}):
      input.operation==="ASSESS"?await recordSupplierQualification(context,input):
      await new ProcurementService().createSupplier(context,{organizationId:context.organizationId,supplierNumber:input.supplierNumber,name:input.name});
    return reply({data:result},201);
  }catch(error){return fail(error);}
}
