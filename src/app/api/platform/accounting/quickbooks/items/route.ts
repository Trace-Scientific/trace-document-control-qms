import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { requirePlatformAuthorization } from "@/lib/platform/authorization";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { discoverQuickBooksServiceItems,mapQuickBooksServiceItem } from "@/lib/platform/quickbooks-item-mapping";
const headers={"Cache-Control":"no-store"};
export async function GET(request:NextRequest){
 try{
 const context=await authenticatePlatformRequest(request);
 requirePlatformAuthorization(context,{permission:"platform.subscription.read"});
 const connectionId=z.string().uuid().parse(request.nextUrl.searchParams.get("connectionId"));
 if(request.nextUrl.searchParams.get("discover")==="true")return NextResponse.json(await discoverQuickBooksServiceItems(context,connectionId),{headers});
 const data=await db.$queryRaw<Array<{purpose:string;externalItemId:string;externalItemName:string;createdAt:Date}>>`
 SELECT m."purpose",m."externalItemId",m."externalItemName",m."createdAt" FROM "CommercialAccountingItemMap" m JOIN "CommercialAccountingConnection" a ON a."id"=m."connectionId"
 WHERE m."connectionId"=${connectionId}::uuid AND a."environment"='SANDBOX'
 `;
 return NextResponse.json({data},{headers});
 }catch(error){return respondSubscriptionError(error);}
}
export async function POST(request:NextRequest){
 try{
 const context=await authenticatePlatformRequest(request);
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true"||request.headers.get("origin")!==new URL(process.env.QBO_SANDBOX_REDIRECT_URI??"").origin)return NextResponse.json({error:"Sandbox configuration unavailable"},{status:403,headers});
 const input=z.object({connectionId:z.string().uuid(),externalItemId:z.string().regex(/^[0-9]{1,200}$/),expectedName:z.string().min(1).max(500),reason:z.string().trim().min(1).max(1000)}).strict().parse(await request.json());
 return NextResponse.json({data:await mapQuickBooksServiceItem(context,input)},{status:201,headers});
 }catch(error){return respondSubscriptionError(error);}
}
