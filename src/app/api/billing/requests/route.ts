import { NextRequest,NextResponse } from "next/server";
import { z } from "zod";
import { ClientBillingAccessDenied,withAnyClientBillingGrant } from "@/lib/billing/client-authorization";
import { billingRequestMaximumPage,billingRequestStatuses } from "@/lib/billing/client-support-requests";
import { HelpSupportInvoiceUnavailable,HelpSupportRequestValidationError,listOwnBillingSupportWorklist,readOwnBillingSupportDetail } from "@/lib/platform/help-support-request";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";

const querySchema=z.object({invoiceId:z.uuid().transform(v=>v.toLowerCase()).optional(),transactionKind:z.enum(["receipt","credit"]).optional(),transactionId:z.uuid().transform(v=>v.toLowerCase()).optional(),status:z.enum(billingRequestStatuses).default("ALL"),
  search:z.string().trim().max(200).default(""),page:z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(z.number().int().max(billingRequestMaximumPage)).default(1)}).strict().refine(q=>(!q.transactionKind&&!q.transactionId)||Boolean(q.invoiceId&&q.transactionKind&&q.transactionId));
const detailSchema=z.object({requestId:z.uuid().transform(v=>v.toLowerCase()),invoiceId:z.uuid().transform(v=>v.toLowerCase()).optional(),
  transactionKind:z.enum(["receipt","credit"]).optional(),transactionId:z.uuid().transform(v=>v.toLowerCase()).optional()}).strict()
  .refine(q=>(!q.transactionKind&&!q.transactionId)||Boolean(q.invoiceId&&q.transactionKind&&q.transactionId));
function reply(body:unknown,status=200){return NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});}
export async function GET(request:NextRequest){
  try{
    const params=request.nextUrl.searchParams;
    if([...params.keys()].some(key=>params.getAll(key).length!==1))return reply({error:"Invalid billing request filters"},400);
    if(params.has("requestId")){
      const {requestId,invoiceId,transactionKind,transactionId}=detailSchema.parse(Object.fromEntries(params));
      const transaction=transactionKind&&transactionId?{kind:transactionKind,id:transactionId}:undefined;
      const detail=await withAnyClientBillingGrant(request,async(tx,scope,grants)=>{
        const canRead=grants.includes("billing.read");
        if(invoiceId&&!canRead)throw new ClientBillingAccessDenied();
        return readOwnBillingSupportDetail(scope,{tx,customerAccountId:canRead?scope.customerAccountId:undefined,invoiceId,transaction},requestId);
      });
      return detail?reply({data:detail}):reply({error:"Billing request unavailable"},404);
    }
    const {invoiceId,transactionKind,transactionId,...filter}=querySchema.parse(Object.fromEntries(params));
    const transaction=transactionKind&&transactionId?{kind:transactionKind,id:transactionId}:undefined;
    const data=await withAnyClientBillingGrant(request,async(tx,scope,grants)=>{
      const canRead=grants.includes("billing.read");
      if(invoiceId&&!canRead)throw new ClientBillingAccessDenied();
      return listOwnBillingSupportWorklist(scope,{tx,customerAccountId:canRead?scope.customerAccountId:undefined,invoiceId,transaction},filter);
    });
    return reply({data});
  }catch(error){
    if(error instanceof AuthenticationRequiredError)return reply({error:"Authentication required"},401);
    if(error instanceof ClientBillingAccessDenied)return reply({error:"Billing access denied"},403);
    if(error instanceof HelpSupportInvoiceUnavailable)return reply({error:"Invoice or transaction unavailable"},404);
    if(error instanceof z.ZodError||error instanceof HelpSupportRequestValidationError)return reply({error:"Invalid billing request filters"},400);
    return reply({error:"Unable to load billing requests"},500);
  }
}
