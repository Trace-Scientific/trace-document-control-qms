import { randomUUID } from "node:crypto";
import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { encryptAccountingToken } from "./quickbooks-crypto";

type Tokens={accessToken:string;refreshToken:string;accessExpiresAt:Date;refreshExpiresAt:Date};

export async function registerQuickBooksSandboxConnection(context:PlatformAuthorizationContext,realmId:string,tokens:Tokens){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(!/^[0-9]{1,200}$/.test(realmId))throw new Error("Invalid QuickBooks company identifier");
 const encoded=process.env.QBO_SANDBOX_ENCRYPTION_KEY;
 const keyVersion=process.env.QBO_SANDBOX_KEY_VERSION;
 if(!encoded||!/^[A-Za-z0-9+/]{43}=$/.test(encoded)||!keyVersion||!/^[-A-Za-z0-9_.]{1,100}$/.test(keyVersion))throw new Error("QuickBooks encryption is not configured");
 const key=Buffer.from(encoded,"base64");
 const connectionId=randomUUID();
 const binding={environment:"SANDBOX" as const,connectionId,keyVersion};
 const access=encryptAccountingToken(tokens.accessToken,key,{...binding,kind:"access"});
 const refresh=encryptAccountingToken(tokens.refreshToken,key,{...binding,kind:"refresh"});
 if(!(tokens.accessExpiresAt.getTime()>Date.now()&&tokens.refreshExpiresAt.getTime()>=tokens.accessExpiresAt.getTime()))throw new Error("Invalid QuickBooks token expiry");
 return db.$transaction(async tx=>{
  const count=await tx.$executeRaw`
   INSERT INTO "CommercialAccountingConnection" ("id","provider","environment","realmId")
   VALUES (${connectionId}::uuid,'QUICKBOOKS_ONLINE','SANDBOX',${realmId})
   ON CONFLICT ("provider","environment","realmId") DO NOTHING
  `;
  if(count!==1)throw new Error("QuickBooks company already registered; reconnect workflow required");
  await tx.$executeRaw`
   INSERT INTO "CommercialAccountingCredential" ("connectionId","encryptedAccessToken","encryptedRefreshToken","keyVersion","accessExpiresAt","refreshExpiresAt")
   VALUES (${connectionId}::uuid,${access},${refresh},${keyVersion},${tokens.accessExpiresAt},${tokens.refreshExpiresAt})
  `;
  await tx.$executeRaw`
   INSERT INTO "PlatformAuditEvent" ("id","platformIdentityId","platformMembershipId","action","entityType","entityId","reason","metadata")
   VALUES (gen_random_uuid(),${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,'accounting.connection.registered','CommercialAccountingConnection',${connectionId}::uuid,'Sandbox OAuth authorization',${JSON.stringify({environment:"SANDBOX",provider:"QUICKBOOKS_ONLINE"})}::jsonb)
  `;
  return {id:connectionId};
 });
}
