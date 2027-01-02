import { NextRequest,NextResponse } from "next/server";
import { z } from "zod";
import { ClientBillingAccessDenied,withAnyClientBillingGrant } from "@/lib/billing/client-authorization";
import {utcDate} from "@/lib/billing/utc-date-filter";
import {isSameOriginBrowserMutation} from "@/lib/security/browser-mutation-origin";
import { billingRequestMaximumPage,billingRequestStatuses } from "@/lib/billing/client-support-requests";
import { HelpSupportInvoiceUnavailable,HelpSupportRequestValidationError,listOwnBillingSupportWorklist,readOwnBillingSupportDetail,exportOwnBillingSupportWorklist,BillingSupportExportLimit } from "@/lib/platform/help-support-request";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";

const scopeSchema=z.object({invoiceId:z.uuid().transform(v=>v.toLowerCase()).optional(),transactionKind:z.enum(["receipt","credit"]).optional(),
  transactionId:z.uuid().transform(v=>v.toLowerCase()).optional(),status:z.enum(billingRequestStatuses).default("ALL"),
  search:z.string().trim().max(200).default(""),start:utcDate.optional(),end:utcDate.optional()}).strict();
const validScope=(q:z.infer<typeof scopeSchema>)=>
  ((!q.transactionKind&&!q.transactionId)||Boolean(q.invoiceId&&q.transactionKind&&q.transactionId))&&(!q.start||!q.end||q.start<=q.end);
const querySchema=scopeSchema.extend({page:z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(z.number().int().max(billingRequestMaximumPage)).default(1)}).refine(validScope);
const exportSchema=scopeSchema.extend({reason:z.string().trim().min(1).max(500)}).refine(validScope);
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

export async function POST(request:NextRequest){
  try{
    if(!isSameOriginBrowserMutation(request))return reply({error:"Invalid request origin"},403);
    if(request.nextUrl.searchParams.size)return reply({error:"Invalid billing request export filters"},400);
    const {invoiceId,transactionKind,transactionId,reason,...filters}=exportSchema.parse(await request.json().catch(()=>null));
    const transaction=transactionKind&&transactionId?{kind:transactionKind,id:transactionId}:undefined;
    const result=await withAnyClientBillingGrant(request,async(tx,scope,grants)=>{
      const canRead=grants.includes("billing.read");
      if(invoiceId&&!canRead)throw new ClientBillingAccessDenied();
      return exportOwnBillingSupportWorklist(scope,{tx,customerAccountId:canRead?scope.customerAccountId:undefined,invoiceId,transaction},filters,reason);
    });
    return new NextResponse(result.csv,{headers:{"Content-Type":"text/csv; charset=utf-8","Content-Disposition":'attachment; filename="trace-qms-billing-requests.csv"',
      "Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","X-Content-SHA256":result.sha256,"X-Row-Count":String(result.rowCount)}});
  }catch(error){
    if(error instanceof AuthenticationRequiredError)return reply({error:"Authentication required"},401);
    if(error instanceof ClientBillingAccessDenied)return reply({error:"Billing access denied"},403);
    if(error instanceof HelpSupportInvoiceUnavailable)return reply({error:"Invoice or transaction unavailable"},404);
    if(error instanceof BillingSupportExportLimit)return reply({error:error.message},422);
    if(error instanceof z.ZodError||error instanceof HelpSupportRequestValidationError)return reply({error:"Invalid billing request export filters or reason"},400);
    return reply({error:"Unable to export billing requests"},500);
  }
}
