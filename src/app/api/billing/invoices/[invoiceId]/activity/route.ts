import { attachFinancialExportReceipt } from "@/lib/billing/client-financial-export-receipt";
import { financialExportPaths } from "@/lib/billing/client-financial-export-scope";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { ClientBillingAccessDenied, withClientBillingScope } from "@/lib/billing/client-authorization";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { financialDownload } from "@/lib/billing/financial-download";
import { InvoiceActivityExportLimit,invoiceActivityCsv,invoiceActivityInput,readInvoiceActivity } from "@/lib/billing/client-invoice-activity";

export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",Vary:"Cookie"};
const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers});
export async function GET(request:NextRequest,{params}:{params:Promise<{invoiceId:string}>}){
  const id=z.uuid().safeParse((await params).invoiceId);
  const query=request.nextUrl.searchParams,input=invoiceActivityInput.safeParse(Object.fromEntries(query));
  if(!id.success||!input.success||[...query.keys()].some(key=>query.getAll(key).length!==1))
    return reply({error:"Invalid invoice activity query"},400);
  try{
    return await withClientBillingScope(request,"billing.read",async(tx,actor)=>{
      const data=await readInvoiceActivity(tx,actor.customerAccountId,id.data,input.data);
      if(!data)return reply({error:"Invoice unavailable"},404);
      if(!input.data.format)return reply({data});
      const {filename,rows,metadata}=invoiceActivityCsv(data);
      const response=financialDownload(filename,rows);
      const receipt=await attachFinancialExportReceipt(response,{path:financialExportPaths.activity(id.data),query:query,format:"csv",recordCount:rows.length,observedAt:data.observedAt});
      await tx.auditEvent.create({data:{organizationId:actor.organizationId,actorUserId:actor.userId,
        action:"BILLING_INVOICE_ACTIVITY_EXPORTED_CSV",entityType:"CommercialInvoice",entityId:data.invoice.id,newHash:receipt.sha256,metadata:{...metadata,...receipt}}});
      return response;
    });
  }catch(error){
    if(error instanceof AuthenticationRequiredError)return reply({error:"Authentication required"},401);
    if(error instanceof ClientBillingAccessDenied)return reply({error:"Billing access denied"},403);
    if(error instanceof InvoiceActivityExportLimit)return reply({error:"More than 10,000 events match this invoice. Contact billing support for assistance."},422);
    return reply({error:"Invoice activity unavailable"},503);
  }
}
