import { attachFinancialExportReceipt } from "@/lib/billing/client-financial-export-receipt";
import { financialExportPaths } from "@/lib/billing/client-financial-export-scope";
import { NextRequest,NextResponse } from "next/server";
import { z } from "zod";
import { ClientBillingAccessDenied,withClientBillingScope } from "@/lib/billing/client-authorization";
import { ClientScheduleLimit,readClientContractSchedule,scheduleCsvRows,scheduleFilters,schedulePageInput } from "@/lib/billing/client-contract-schedule";
import { financialDownload } from "@/lib/billing/financial-download";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";

export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",Vary:"Cookie"};
export async function GET(request:NextRequest,{params}:{params:Promise<{subscriptionId:string}>}){
  try{
    const id=z.string().uuid().parse((await params).subscriptionId),queryParams=request.nextUrl.searchParams;
    if(new Set(queryParams.keys()).size!==queryParams.size)return NextResponse.json({error:"Invalid contract schedule filters"},{status:400,headers});
    const {format,...query}=Object.fromEntries(queryParams);
    const csv=z.literal("csv").optional().parse(format)==="csv";
    const filters=csv?{...scheduleFilters.parse(query),page:1}:schedulePageInput.parse(query);
    return await withClientBillingScope(request,"billing.read",async(tx,scope)=>{
      const result=await readClientContractSchedule(tx,scope.customerAccountId,id,filters,csv?"export":"page");
      if(!result)return NextResponse.json({error:"Contract unavailable"},{status:404,headers});
      if(!csv)return NextResponse.json({data:result},{headers});
      const rows=scheduleCsvRows(result);
      const response=financialDownload("trace-qms-contract-billing-schedule.csv",rows);
      const receipt=await attachFinancialExportReceipt(response,{path:financialExportPaths.schedule(id),query:queryParams,format:"csv",recordCount:rows.length,observedAt:result.observedAt});
      await tx.auditEvent.create({data:{organizationId:scope.organizationId,actorUserId:scope.userId,entityType:"CustomerAccount",entityId:scope.customerAccountId,
        action:"BILLING_DOCUMENT_EXPORTED",newHash:receipt.sha256,metadata:{kind:"contract-billing-schedule",format:"csv",subscriptionId:id,
          window:filters.window,invoices:filters.invoices,start:filters.start??null,end:filters.end??null,
          complete:result.complete,periodCount:result.periodCount,rowCount:result.rows.length,observedAt:result.observedAt,...receipt}}});
      return response;
    });
  }catch(error){
    if(error instanceof AuthenticationRequiredError)return NextResponse.json({error:"Authentication required"},{status:401,headers});
    if(error instanceof ClientBillingAccessDenied)return NextResponse.json({error:"Billing access denied"},{status:403,headers});
    if(error instanceof ClientScheduleLimit)return NextResponse.json({error:error.message},{status:422,headers});
    if(error instanceof z.ZodError)return NextResponse.json({error:"Invalid contract schedule filters"},{status:400,headers});
    return NextResponse.json({error:"Contract billing schedule unavailable"},{status:500,headers});
  }
}
