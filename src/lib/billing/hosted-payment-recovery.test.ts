import { randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { planHostedSandboxCheckout, type HostedSandboxSession } from "./hosted-payment-checkout";
import { classifyRecoveryLookup, recoveryTarget } from "./hosted-payment-recovery";
import { hostedSandboxSessionCrypto } from "./hosted-payment-session-crypto";

const now = "2026-12-22T16:00:00.000Z";
const configuration = {mode:"SANDBOX" as const,provider:"synthetic",providerAccountId:"merchant",checkoutOrigins:["https://checkout.example.invalid"],currencies:["USD"],maxAmountCents:50000,maxSessionSeconds:600,maxWebhookAgeSeconds:300};
const scope = {customerAccountId:randomUUID(),userId:randomUUID()};
const plan=planHostedSandboxCheckout(configuration,scope,{id:randomUUID(),customerAccountId:scope.customerAccountId,status:"OPEN",revision:"revision",remainingCents:"500",currency:"USD"},randomUUID())!;
const requestId=randomUUID(), target=recoveryTarget(plan,requestId);
const session:HostedSandboxSession={requestId,provider:target.provider,providerAccountId:target.providerAccountId,providerSessionId:"session-1",providerPaymentId:"payment-1",amountCents:500,currency:"USD",checkoutUrl:"https://checkout.example.invalid/session/secret",expiresAt:"2026-12-22T16:05:00.000Z"};
const open = {...target,status:"OPEN",session};

describe("authenticated lookup recovery policy",()=>{
  it("uses only the original immutable request and provider idempotency key",()=>{
    expect(target).toEqual({provider:"synthetic",providerAccountId:"merchant",requestId,providerIdempotencyKey:plan.providerIdempotencyKey,amountCents:500,currency:"USD"});
    expect(classifyRecoveryLookup(configuration,plan,requestId,open,now)).toEqual({status:"OPEN",session});
  });
  it.each([{provider:"other"},{providerAccountId:"other"},{requestId:randomUUID()},{providerIdempotencyKey:"a".repeat(64)},{amountCents:501},{currency:"EUR"},{cardNumber:"not-accepted"},{session:{...session,checkoutUrl:"https://untrusted.example.invalid"}},{session:{...session,expiresAt:now}},{session:{...session,providerPaymentId:""}}])("rejects an unsafe or mismatched response %j",patch=>{
    expect(classifyRecoveryLookup(configuration,plan,requestId,{...open,...patch},now)).toEqual({status:"INVALID"});
  });
  it("retains lookup absence and terminal statuses as evidence, not session authorization",()=>{
    expect(classifyRecoveryLookup(configuration,plan,requestId,{...target,status:"NOT_FOUND"},now)).toEqual({status:"NOT_FOUND"});
    expect(classifyRecoveryLookup(configuration,plan,requestId,{...target,status:"SETTLED",providerPaymentId:"payment-1"},now)).toEqual({status:"SETTLED",providerPaymentId:"payment-1"});
    expect(classifyRecoveryLookup(configuration,plan,requestId,{...target,status:"SETTLED",providerPaymentId:"payment-1",session},now)).toEqual({status:"INVALID"});
  });
});
describe("versioned hosted sandbox session encryption",()=>{
  function row(crypto:ReturnType<typeof hostedSandboxSessionCrypto>) {
    const encrypted=crypto.seal(session);
    const {checkoutUrl: _checkoutUrl,...metadata}=session;
    // Ensure only ciphertext and metadata enter the persisted representation.
    expect(_checkoutUrl).toBe(session.checkoutUrl);
    return {...metadata,expiresAt:new Date(session.expiresAt),checkoutCiphertext:encrypted.ciphertext,checkoutTag:encrypted.tag,checkoutNonce:encrypted.nonce,keyVersion:encrypted.keyVersion};
  }
  it("reads legacy ciphertext and rotates new writes without mutating previous evidence",()=>{
    const old=randomBytes(32), next=randomBytes(32), legacy=row(hostedSandboxSessionCrypto(old));
    const ring=hostedSandboxSessionCrypto({activeKeyId:"v2",keys:{"legacy-v1":old,v2:next}});
    expect(ring.unseal(legacy)).toEqual(session);
    const versioned=row(ring);
    expect(versioned.keyVersion).toBe("v2");
    expect(ring.unseal(versioned)).toEqual(session);
    expect(Buffer.from(versioned.checkoutCiphertext).includes(Buffer.from(session.checkoutUrl))).toBe(false);
    expect(()=>hostedSandboxSessionCrypto(old).unseal(versioned)).toThrow();
    expect(()=>hostedSandboxSessionCrypto({activeKeyId:"v2",keys:{v2:next}}).unseal(legacy)).toThrow();
  });
  it("authenticates key version and metadata and isolates copied key material",()=>{
    const key=randomBytes(32), crypto=hostedSandboxSessionCrypto({activeKeyId:"v2",keys:{v2:key,v3:key}});
    const encrypted=row(crypto); key.fill(0);
    expect(crypto.unseal(encrypted)).toEqual(session);
    expect(()=>crypto.unseal({...encrypted,keyVersion:"v3"})).toThrow();
    expect(()=>crypto.unseal({...encrypted,providerPaymentId:"other"})).toThrow();
    expect(()=>crypto.unseal({...encrypted,checkoutTag:randomBytes(16)})).toThrow();
  });
  it("rejects malformed keyrings and missing active keys",()=>{
    expect(()=>hostedSandboxSessionCrypto(randomBytes(31))).toThrow();
    expect(()=>hostedSandboxSessionCrypto({activeKeyId:"v2",keys:{v1:randomBytes(32)}})).toThrow();
    expect(()=>hostedSandboxSessionCrypto({activeKeyId:"invalid key",keys:{"invalid key":randomBytes(32)}})).toThrow();
  });
});
