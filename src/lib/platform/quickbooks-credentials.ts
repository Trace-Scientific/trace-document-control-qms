import { randomUUID } from "node:crypto";
import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { encryptAccountingToken, decryptAccountingToken } from "./quickbooks-crypto";

type Tokens={accessToken:string;refreshToken:string;accessExpiresAt:Date;refreshExpiresAt:Date};

export async function registerQuickBooksSandboxConnection(context:PlatformAuthorizationContext,realmId:string,tokens:Tokens){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(!/^[0-9]{1,200}$/.test(realmId))throw new Error("Invalid QuickBooks company identifier");
 const encoded=process.env.QBO_SANDBOX_ENCRYPTION_KEY;
 const keyVersion=process.env.QBO_SANDBOX_KEY_VERSION;
 if(!encoded||!/^[A-Za-z0-9+/]{43}=$/.test(encoded)||!keyVersion||!/^[-A-Za-z0-9_.]{1,100}$/.test(keyVersion))throw new Error("QuickBooks encryption is not configured");
 const key=Buffer.from(encoded,"base64");
 if(!(tokens.accessExpiresAt.getTime()>Date.now()&&tokens.refreshExpiresAt.getTime()>=tokens.accessExpiresAt.getTime()))throw new Error("Invalid QuickBooks token expiry");
 return db.$transaction(async tx=>{
  const candidate=randomUUID();
  const count=await tx.$executeRaw`
   INSERT INTO "CommercialAccountingConnection" ("id","provider","environment","realmId")
   VALUES (${candidate}::uuid,'QUICKBOOKS_ONLINE','SANDBOX',${realmId})
   ON CONFLICT ("provider","environment","realmId") DO NOTHING
  `;
  const rows=await tx.$queryRaw<Array<{id:string}>>`
   SELECT "id" FROM "CommercialAccountingConnection"
   WHERE "provider"='QUICKBOOKS_ONLINE' AND "environment"='SANDBOX' AND "realmId"=${realmId} FOR UPDATE
  `;
  const connectionId=rows[0]?.id;
  if(!connectionId)throw new Error("QuickBooks company unavailable");
  const existing=await tx.$queryRaw<Array<{connectionId:string}>>`
   SELECT "connectionId" FROM "CommercialAccountingCredential" WHERE "connectionId"=${connectionId}::uuid FOR UPDATE
  `;
  if(existing.length)throw new Error("Disconnect existing credentials before reconnecting");
  const binding={environment:"SANDBOX" as const,connectionId,keyVersion};
  const access=encryptAccountingToken(tokens.accessToken,key,{...binding,kind:"access"});
  const refresh=encryptAccountingToken(tokens.refreshToken,key,{...binding,kind:"refresh"});
  await tx.$executeRaw`
   INSERT INTO "CommercialAccountingCredential" ("connectionId","encryptedAccessToken","encryptedRefreshToken","keyVersion","accessExpiresAt","refreshExpiresAt")
   VALUES (${connectionId}::uuid,${access},${refresh},${keyVersion},${tokens.accessExpiresAt},${tokens.refreshExpiresAt})
  `;
  await tx.$executeRaw`
   INSERT INTO "PlatformAuditEvent" ("id","platformIdentityId","platformMembershipId","action","entityType","entityId","reason","metadata")
   VALUES (gen_random_uuid(),${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,${count===1?'accounting.connection.registered':'accounting.connection.reconnected'},'CommercialAccountingConnection',${connectionId}::uuid,'Sandbox OAuth authorization',${JSON.stringify({environment:"SANDBOX",provider:"QUICKBOOKS_ONLINE"})}::jsonb)
  `;
  return {id:connectionId};
 });
}

type StoredCredential={encryptedAccessToken:string;encryptedRefreshToken:string;keyVersion:string;accessExpiresAt:Date;refreshExpiresAt:Date;lockVersion:number};

// Internal server-side service. Never serialize the returned access token to a browser.
export async function getQuickBooksSandboxAccessToken(context:PlatformAuthorizationContext,connectionId:string){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true")throw new Error("QuickBooks sandbox unavailable");
 const encoded=process.env.QBO_SANDBOX_ENCRYPTION_KEY;
 const keyVersion=process.env.QBO_SANDBOX_KEY_VERSION;
 if(!encoded||!/^[A-Za-z0-9+/]{43}=$/.test(encoded)||!keyVersion)throw new Error("QuickBooks encryption is not configured");
 const key=Buffer.from(encoded,"base64");
 const {refreshQuickBooksTokens}=await import("./quickbooks-oauth-client");
 return db.$transaction(async tx=>{
  const rows=await tx.$queryRaw<StoredCredential[]>`
   SELECT c."encryptedAccessToken",c."encryptedRefreshToken",c."keyVersion",c."accessExpiresAt",c."refreshExpiresAt",c."lockVersion"
   FROM "CommercialAccountingCredential" c JOIN "CommercialAccountingConnection" a ON a."id"=c."connectionId"
   WHERE c."connectionId"=${connectionId}::uuid AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
   FOR UPDATE OF c
  `;
  const row=rows[0];
  if(!row||row.keyVersion!==keyVersion)throw new Error("QuickBooks credentials unavailable");
  const binding={environment:"SANDBOX" as const,connectionId,keyVersion};
  if(row.accessExpiresAt.getTime()>Date.now()+120000)return decryptAccountingToken(row.encryptedAccessToken,key,{...binding,kind:"access"});
  if(row.refreshExpiresAt.getTime()<=Date.now()+30000)throw new Error("QuickBooks reauthorization required");
  const refresh=decryptAccountingToken(row.encryptedRefreshToken,key,{...binding,kind:"refresh"});
  const tokens=await refreshQuickBooksTokens(refresh);
  const access=encryptAccountingToken(tokens.accessToken,key,{...binding,kind:"access"});
  const replacement=encryptAccountingToken(tokens.refreshToken,key,{...binding,kind:"refresh"});
  const count=await tx.$executeRaw`
   UPDATE "CommercialAccountingCredential" SET "encryptedAccessToken"=${access},"encryptedRefreshToken"=${replacement},
    "accessExpiresAt"=${tokens.accessExpiresAt},"refreshExpiresAt"=${tokens.refreshExpiresAt},"lockVersion"="lockVersion"+1,"updatedAt"=CURRENT_TIMESTAMP
   WHERE "connectionId"=${connectionId}::uuid AND "lockVersion"=${row.lockVersion}
  `;
  if(count!==1)throw new Error("QuickBooks credential refresh conflict");
  return tokens.accessToken;
 },{maxWait:5000,timeout:25000});
}

export async function disconnectQuickBooksSandbox(context:PlatformAuthorizationContext,connectionId:string,reason:string){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 const explanation=reason.trim();
 if(!explanation||explanation.length>1000)throw new Error("Disconnection reason required");
 const encoded=process.env.QBO_SANDBOX_ENCRYPTION_KEY;
 const keyVersion=process.env.QBO_SANDBOX_KEY_VERSION;
 if(!encoded||!/^[A-Za-z0-9+/]{43}=$/.test(encoded)||!keyVersion)throw new Error("QuickBooks encryption is not configured");
 const key=Buffer.from(encoded,"base64");
 const {revokeQuickBooksToken}=await import("./quickbooks-oauth-client");
 return db.$transaction(async tx=>{
  const rows=await tx.$queryRaw<StoredCredential[]>`
   SELECT c.* FROM "CommercialAccountingCredential" c JOIN "CommercialAccountingConnection" a ON a."id"=c."connectionId"
   WHERE c."connectionId"=${connectionId}::uuid AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
   FOR UPDATE OF c
  `;
  const row=rows[0];
  if(!row||row.keyVersion!==keyVersion)throw new Error("QuickBooks credentials unavailable");
  const refresh=decryptAccountingToken(row.encryptedRefreshToken,key,{environment:"SANDBOX",connectionId,keyVersion,kind:"refresh"});
  await revokeQuickBooksToken(refresh);
  const count=await tx.$executeRaw`
   DELETE FROM "CommercialAccountingCredential" WHERE "connectionId"=${connectionId}::uuid AND "lockVersion"=${row.lockVersion}
  `;
  if(count!==1)throw new Error("QuickBooks credential conflict");
  await tx.$executeRaw`
   INSERT INTO "PlatformAuditEvent" ("id","platformIdentityId","platformMembershipId","action","entityType","entityId","reason","metadata")
   VALUES (gen_random_uuid(),${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,'accounting.connection.disconnected','CommercialAccountingConnection',${connectionId}::uuid,${explanation},${JSON.stringify({environment:"SANDBOX",providerRevocationConfirmed:true})}::jsonb)
  `;
  return {id:connectionId};
 },{maxWait:5000,timeout:25000});
}
