import { NextRequest,NextResponse } from "next/server";
import { z } from "zod";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { creditObservationDecisionInput,creditObservationPreviewInput,creditObservationRecordInput,decideCreditObservation,listCreditObservations,previewCreditObservation,recordCreditObservation } from "@/lib/platform/quickbooks-credit-observations";
const headers={"Cache-Control":"private, no-store"};
export async function GET(request:NextRequest){
  try{
    const context=await authenticatePlatformRequest(request);
    const q=request.nextUrl.searchParams;
    const connectionId=z.string().uuid().parse(q.get("connectionId"));
    const page=z.coerce.number().int().min(1).max(100000).parse(q.get("page")??1);
    const view=z.enum(["pending","follow-up","all"]).parse(q.get("view")??"pending");
    return NextResponse.json({data:await listCreditObservations(context,connectionId,page,view)},{headers});
  }catch(error){return respondSubscriptionError(error);}
}
export async function POST(request:NextRequest){
  try{
    const context=await authenticatePlatformRequest(request);
    let allowed=false;
    try{allowed=process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED==="true"&&request.headers.get("origin")===new URL(process.env.QBO_SANDBOX_REDIRECT_URI??"").origin;}catch{/* no configured origin */}
    if(!allowed)return NextResponse.json({error:"Sandbox credit observation unavailable"},{status:403,headers});
    const input=z.discriminatedUnion("action",[creditObservationPreviewInput,creditObservationRecordInput,creditObservationDecisionInput]).parse(await request.json());
    if(input.action==="PREVIEW"){
      return NextResponse.json({data:await previewCreditObservation(context,{connectionId:input.connectionId,externalCreditMemoId:input.externalCreditMemoId,externalApplicationId:input.externalApplicationId})},{headers});
    }
    const result=input.action==="RECORD"?await recordCreditObservation(context,input):await decideCreditObservation(context,input);
    return NextResponse.json({data:result},{headers,status:result.replayed?200:201});
  }catch(error){return respondSubscriptionError(error);}
}
