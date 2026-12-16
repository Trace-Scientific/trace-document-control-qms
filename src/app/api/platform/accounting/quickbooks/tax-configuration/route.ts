import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { listQuickBooksTaxConfiguration,saveQuickBooksTaxConfiguration } from "@/lib/platform/quickbooks-tax-configuration";
const headers={"Cache-Control":"no-store"};
export async function GET(request:NextRequest){
 try{
 const context=await authenticatePlatformRequest(request);
 const connectionId=z.string().uuid().parse(request.nextUrl.searchParams.get("connectionId"));
 return NextResponse.json({data:await listQuickBooksTaxConfiguration(context,connectionId)},{headers});
 }catch(error){return respondSubscriptionError(error);}
}
export async function POST(request:NextRequest){
 try{
 const context=await authenticatePlatformRequest(request);
 if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true"||request.headers.get("origin")!==new URL(process.env.QBO_SANDBOX_REDIRECT_URI??"").origin)return NextResponse.json({error:"Sandbox configuration unavailable"},{status:403,headers});
 const input=z.object({connectionId:z.string().uuid(),treatment:z.enum(["NON_TAXABLE_CONFIRMED","TAX_REVIEW_REQUIRED"]),reason:z.string().trim().min(1).max(1000)}).strict().parse(await request.json());
 return NextResponse.json({data:await saveQuickBooksTaxConfiguration(context,input)},{status:201,headers});
 }catch(error){return respondSubscriptionError(error);}
}
