import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticatePlatformRequest, PlatformAuthenticationRequiredError } from "@/lib/platform/authenticated-request";
import { PlatformAuthorizationError } from "@/lib/platform/authorization";
import { PlatformAuditReadService } from "@/lib/platform/audit-read";

const service=new PlatformAuditReadService();

const querySchema=z.object({
  action:z.string().max(200).optional(),
  exactAction:z.string().trim().min(1).max(200).optional(),
  entityType:z.string().max(200).optional(),
  entityId:z.string().uuid().optional(),
  actorIdentityId:z.string().uuid().optional(),
  from:z.string().datetime().transform(v=>new Date(v)).optional(),
  to:z.string().datetime().transform(v=>new Date(v)).optional(),
  cursorOccurredAt:z.string().datetime().transform(v=>new Date(v)).optional(),
  cursorId:z.string().uuid().optional(),
  limit:z.coerce.number().int().min(1).max(200).optional(),
}).refine(v=>(v.cursorOccurredAt===undefined)===(v.cursorId===undefined),{
  message:"cursorOccurredAt and cursorId must be provided together"
});

export async function GET(request:NextRequest){
  try{
    const context=await authenticatePlatformRequest(request);
    const raw=Object.fromEntries(request.nextUrl.searchParams.entries());
    const query=querySchema.parse(raw);
    const data=await service.list(context,query);
    return NextResponse.json(data,{headers:{"Cache-Control":"no-store"}});
  }catch(error){
    const headers={"Cache-Control":"no-store"};
    if(error instanceof PlatformAuthenticationRequiredError)return NextResponse.json({error:"Platform authentication required"},{status:401,headers});
    if(error instanceof PlatformAuthorizationError)return NextResponse.json({error:"Platform access denied"},{status:403,headers});
    if(error instanceof z.ZodError)return NextResponse.json({error:"Invalid platform audit filters"},{status:400,headers});
    return NextResponse.json({error:"Platform audit could not be loaded."},{status:500,headers});
  }
}
