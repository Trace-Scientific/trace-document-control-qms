import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";

export async function listQuickBooksConnections(context:PlatformAuthorizationContext){
 requirePlatformAuthorization(context,{permission:"platform.subscription.read"});
 return db.$queryRaw<Array<{id:string;environment:string;realmId:string;createdAt:Date;status:string;accessExpiresAt:Date|null;refreshExpiresAt:Date|null}>>`
 SELECT a."id",a."environment",a."realmId",a."createdAt",c."accessExpiresAt",c."refreshExpiresAt",
 CASE WHEN c."connectionId" IS NULL THEN 'DISCONNECTED'
 WHEN c."refreshExpiresAt"<=CURRENT_TIMESTAMP THEN 'REAUTHORIZATION_REQUIRED'
 WHEN c."accessExpiresAt"<=CURRENT_TIMESTAMP+interval '2 minutes' THEN 'REFRESH_REQUIRED'
 ELSE 'CREDENTIALS_AVAILABLE' END AS "status"
 FROM "CommercialAccountingConnection" a LEFT JOIN "CommercialAccountingCredential" c ON c."connectionId"=a."id"
 WHERE a."provider"='QUICKBOOKS_ONLINE' ORDER BY a."createdAt" DESC,a."id"
 `;
}
