import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { discoverQuickBooksTaxCodes } from "@/lib/platform/quickbooks-tax-code-discovery";
import { listQuickBooksTaxCodeMappings,saveQuickBooksTaxCodeMapping,taxCodeMappingInput } from "@/lib/platform/quickbooks-tax-code-mapping";
const headers={"Cache-Control":"no-store"};
export async function GET(request:NextRequest){
 try{
 const context=await authenticatePlatformRequest(request);
 const connectionId=z.string().uuid().parse(request.nextUrl.searchParams.get("connectionId"));
 if(request.nextUrl.searchParams.get("discover")==="true")return NextResponse.json(await discoverQuickBooksTaxCodes(context,connectionId),{headers});
 return NextResponse.json({data:await listQuickBooksTaxCodeMappings(context,connectionId)},{headers});
 }catch(error){return respondSubscriptionError(error);}
}
export async function POST(request:NextRequest){
 try{
 const context=await authenticatePlatformRequest(request);
 if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true"||request.headers.get("origin")!==new URL(process.env.QBO_SANDBOX_REDIRECT_URI??"").origin)return NextResponse.json({error:"Sandbox configuration unavailable"},{status:403,headers});
 const input=taxCodeMappingInput.parse(await request.json());
 return NextResponse.json({data:await saveQuickBooksTaxCodeMapping(context,input)},{status:201,headers});
 }catch(error){return respondSubscriptionError(error);}
}
