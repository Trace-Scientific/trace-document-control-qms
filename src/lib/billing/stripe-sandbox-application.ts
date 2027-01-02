import type { PrismaClient } from "@prisma/client";
import { createStripeSandboxAdapter, stripeSandboxSignatureHeaders } from "./stripe-sandbox-adapter";
import { createHostedSandboxCheckout, type HostedCheckoutScope } from "./hosted-payment-checkout";
import { createPostgresHostedSandboxCheckoutStore } from "./hosted-payment-postgres-checkout";
import {createPostgresStripeSandboxRetryStore} from "./stripe-sandbox-retry-postgres";
import { createPostgresHostedSandboxRecoveryStore } from "./hosted-payment-postgres-recovery";
import { createPostgresHostedSandboxWebhookStore } from "./hosted-payment-postgres-webhook";
import { intakeHostedSandboxWebhook } from "./hosted-payment-webhook";
import { collectHostedSandboxWebhookStream, type RawHeaders } from "./hosted-payment-webhook-stream";
import { intakeStripeSandboxFinancialWebhook } from "./stripe-sandbox-financial-webhook";
import { createPostgresStripeFinancialWebhookStore } from "./stripe-sandbox-financial-webhook-postgres";
import { createPostgresStripeSandboxFinancialStore } from "./stripe-sandbox-financial-postgres";
import { hostedSandboxConnection, paymentUuid } from "./hosted-payment-connection";
import { hostedSandboxSessionCrypto, type HostedSandboxKeyInput } from "./hosted-payment-session-crypto";

/** Detached sandbox composition. No route, environment variables, global fetch
 * fallback, or public scope derivation. Only trusted server/test code may supply
 * credentials, transport, key custody and already authorized tenant scope. */
export function createStripeSandboxApplication(client:PrismaClient,configuration:unknown,credentials:unknown,dependencies:{
  clock:()=>Date;fetch:(url:string,init:RequestInit)=>Promise<Response>;keys:HostedSandboxKeyInput;
}){
  if(typeof dependencies.fetch!=="function")throw new Error("Explicit sandbox transport required");
  const policy=hostedSandboxConnection.parse(configuration);
  const clockSource=dependencies.clock;
  const inputKeys=dependencies.keys;
  // Copy the explicit key ring at composition time rather than retaining caller buffers.
  hostedSandboxSessionCrypto(inputKeys);
  const keys=inputKeys instanceof Uint8Array?Uint8Array.from(inputKeys):{
    activeKeyId:inputKeys.activeKeyId,keys:Object.fromEntries(Object.entries(inputKeys.keys).map(([id,key])=>[id,Uint8Array.from(key)])),
  };
  const adapter=createStripeSandboxAdapter(policy,credentials,{clock:clockSource,fetch:dependencies.fetch});
  const checkoutReceipts=createPostgresHostedSandboxWebhookStore(client,policy);
  const financialReceipts=createPostgresStripeFinancialWebhookStore(client,policy);
  return {
    forScope(inputScope:HostedCheckoutScope){
      const scope=Object.freeze({customerAccountId:paymentUuid.parse(inputScope.customerAccountId),userId:paymentUuid.parse(inputScope.userId)});
      const checkout=createPostgresHostedSandboxCheckoutStore(client,policy,scope,keys);
      const recovery=createPostgresHostedSandboxRecoveryStore(client,policy,scope,keys);
      const financial=createPostgresStripeSandboxFinancialStore(client,policy,scope,adapter.financialEvidence);
      const retry=createPostgresStripeSandboxRetryStore(client,policy,scope);
      const execute=(command:unknown)=>createHostedSandboxCheckout(command,scope,policy,{clock:clockSource,readInvoice:checkout.readInvoice,store:checkout,adapter:adapter.checkout});
      return {
        checkout:execute,
        retryCheckout:async (rootRequestId:string)=>{
          try{const command=await retry.ownerRetryCommand(rootRequestId);return command?await execute(command):{kind:"HELD" as const};}
          catch{return {kind:"REVIEW_REQUIRED" as const};}
        },
        recovery:{open:recovery.open,inspect:recovery.inspect,listCases:recovery.listCases,history:recovery.history,review:recovery.review,
          reconcile:(caseId:string)=>recovery.reconcile(caseId,adapter.recovery)},
        financial:{reconcile:financial.reconcile,history:financial.history},
      };
    },
    async intake(delivery:{rawHeaders:RawHeaders;body:AsyncIterable<Uint8Array>}){
      const collected=await collectHostedSandboxWebhookStream(delivery,stripeSandboxSignatureHeaders);
      if(collected.kind!=="COLLECTED")return collected;
      let instant:number;
      try{instant=clockSource().getTime();if(!Number.isFinite(instant))return {kind:"RETRY_REQUIRED"} as const;}catch{return {kind:"RETRY_REQUIRED"} as const;}
      const clock=()=>new Date(instant);
      const checkout=await intakeHostedSandboxWebhook(policy,collected.delivery,{clock,adapter:adapter.webhook,store:checkoutReceipts});
      if(checkout.kind==="RECORDED")return {...checkout,rail:"CHECKOUT" as const};
      // Only an authenticated, unsupported event can enter the second parser.
      // Never retry storage errors or invalid signatures through another rail.
      if(checkout.kind!=="INVALID_EVENT")return checkout;
      const financial=await intakeStripeSandboxFinancialWebhook(policy,collected.delivery,{clock,adapter:adapter.financialWebhook,store:financialReceipts});
      return financial.kind==="RECORDED"?{...financial,rail:"FINANCIAL" as const}:financial;
    },
  };
}
