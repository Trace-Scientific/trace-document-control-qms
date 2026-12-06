import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { recoveryClientKey } from "@/lib/security/recovery-client";
import { allowRecoveryRequest } from "@/lib/security/recovery-rate-limit";
import { redeemAdministratorEnrollment } from "@/lib/platform/redeem-administrator-enrollment";

export const runtime="nodejs";
const schema=z.object({token:z.string().regex(/^[A-Za-z0-9_-]{43}$/),password:z.string().min(12).max(256)}).strict();
const reply=(status:number,message:string)=>NextResponse.json({message},{status,headers:{"Cache-Control":"no-store"}});
export async function POST(request:NextRequest){
  if(process.env.ADMINISTRATOR_ENROLLMENT_ENABLED!=="true"||process.env.RECOVERY_INGRESS_VERIFIED!=="true")return reply(503,"Administrator enrollment is unavailable.");
  const key=recoveryClientKey(request.headers,process.env.RECOVERY_TRUSTED_CLIENT_HEADER);
  const secret=process.env.ADMINISTRATOR_ENROLLMENT_RATE_SECRET??"";
  if(!key||secret.length<32)return reply(503,"Administrator enrollment is unavailable.");
  if(!await allowRecoveryRequest({operation:"complete",trustedClientKey:key,secret}))return reply(429,"Enrollment cannot be completed at this time.");
  const invalid=()=>reply(400,"Enrollment could not be completed. Check the invitation and password or contact your administrator.");
  if(request.headers.get("content-type")?.split(";")[0].trim()!=="application/json")return invalid();
  try{
    const reader=request.body?.getReader();
    if(!reader)return invalid();
    const decoder=new TextDecoder();let raw="",bytes=0;
    while(true){
      const chunk=await reader.read();
      if(chunk.done){raw+=decoder.decode();break;}
      bytes+=chunk.value.byteLength;
      if(bytes>8192){await reader.cancel();return invalid();}
      raw+=decoder.decode(chunk.value,{stream:true});
    }
    const parsed=schema.safeParse(JSON.parse(raw));
    if(!parsed.success)return invalid();
    if(!await redeemAdministratorEnrollment(parsed.data.token,parsed.data.password))return invalid();
    return reply(200,"Administrator enrollment completed. Your laboratory must be activated before sign-in.");
  }catch{
    return invalid();
  }
}
