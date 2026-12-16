import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { createAccountingOAuthState, hashAccountingOAuthState, type AccountingEnvironment } from "./quickbooks-crypto";

function authorize(context:PlatformAuthorizationContext,environment:AccountingEnvironment) {
  requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
  // Production authorization remains disabled until a separately approved release.
  if(environment!=="SANDBOX") throw new Error("Accounting authorization environment unavailable");
}

export async function issueQuickBooksOAuthState(context:PlatformAuthorizationContext,environment:AccountingEnvironment) {
  authorize(context,environment);
  const state=createAccountingOAuthState();
  await db.$executeRaw`
    INSERT INTO "CommercialAccountingOAuthState" ("stateHash","environment","platformIdentityId","platformMembershipId","expiresAt")
    VALUES (${hashAccountingOAuthState(state)},${environment},${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,CURRENT_TIMESTAMP+interval '10 minutes')
  `;
  return state;
}

export async function consumeQuickBooksOAuthState(context:PlatformAuthorizationContext,environment:AccountingEnvironment,state:string) {
  authorize(context,environment);
  const count=await db.$executeRaw`
    UPDATE "CommercialAccountingOAuthState" SET "consumedAt"=CURRENT_TIMESTAMP
    WHERE "stateHash"=${hashAccountingOAuthState(state)}
      AND "environment"=${environment}
      AND "platformIdentityId"=${context.platformIdentityId}::uuid
      AND "platformMembershipId"=${context.platformMembershipId}::uuid
      AND "consumedAt" IS NULL AND "expiresAt">CURRENT_TIMESTAMP
  `;
  if(count!==1) throw new Error("Accounting authorization expired or invalid");
}
