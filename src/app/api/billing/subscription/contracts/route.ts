import { attachFinancialExportReceipt } from "@/lib/billing/client-financial-export-receipt";
import { financialExportPaths } from "@/lib/billing/client-financial-export-scope";
import { NextResponse,type NextRequest } from "next/server";
import { z } from "zod";
import { ClientBillingAccessDenied,withClientBillingScope } from "@/lib/billing/client-authorization";
import { contractHistoryCsvRows,contractHistoryExportLimit,contractHistoryFilters,contractHistoryInput,readClientContractHistory } from "@/lib/billing/client-contract-history";
import { financialDownload } from "@/lib/billing/financial-download";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";

export const dynamic="force-dynamic";
export async function GET(request:NextRequest){
  const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",Vary:"Cookie"};
  try{
    const params=request.nextUrl.searchParams;
    if(new Set(params.keys()).size!==params.size)return NextResponse.json({error:"Invalid contract history filter"},{status:400,headers});
    const {format,...query}=Object.fromEntries(params);
    const csv=z.literal("csv").optional().parse(format)==="csv";
    const filters=csv?{...contractHistoryFilters.parse(query),page:1}:contractHistoryInput.parse(query);
    return await withClientBillingScope(request,"billing.read",async(tx,scope)=>{
      const history=await readClientContractHistory(tx,scope.customerAccountId,filters,csv?"export":"page");
      if(!csv)return NextResponse.json({data:{...history,filters:{status:filters.status,start:filters.start??null,end:filters.end??null}}},{headers});
      if(history.hasMore)return NextResponse.json({error:`More than ${contractHistoryExportLimit} contracts match. Narrow the contract start range.`},{status:422,headers});
      const rows=contractHistoryCsvRows(history.rows,history.observedAt);
      const response=financialDownload("trace-qms-subscription-contract-history.csv",rows);
      const receipt=await attachFinancialExportReceipt(response,{path:financialExportPaths.contracts,query:params,format:"csv",recordCount:rows.length,observedAt:history.observedAt});
      await tx.auditEvent.create({data:{organizationId:scope.organizationId,actorUserId:scope.userId,entityType:"CustomerAccount",
        entityId:scope.customerAccountId,action:"BILLING_DOCUMENT_EXPORTED",newHash:receipt.sha256,metadata:{kind:"subscription-contract-history",format:"csv",
          status:filters.status,start:filters.start??null,end:filters.end??null,observedAt:history.observedAt,rowCount:history.rows.length,...receipt}}});
      return response;
    });
  }catch(error){
    if(error instanceof AuthenticationRequiredError)return NextResponse.json({error:"Authentication required"},{status:401,headers});
    if(error instanceof ClientBillingAccessDenied)return NextResponse.json({error:"Billing access denied"},{status:403,headers});
    if(error instanceof z.ZodError)return NextResponse.json({error:"Invalid contract history filter"},{status:400,headers});
    return NextResponse.json({error:"Contract history unavailable"},{status:500,headers});
  }
}
