import {randomUUID} from "node:crypto";
import type {PrismaClient} from "@prisma/client";
import {expect,it,vi} from "vitest";
import {createCommercialSettlementOutboxRehearsal,rehearsalAttestation} from "./commercial-settlement-outbox-rehearsal";
const scope={customerAccountId:randomUUID(),invoiceId:randomUUID(),identityId:randomUUID(),membershipId:randomUUID(),attestation:rehearsalAttestation};
const capture={eventId:randomUUID(),paymentKey:randomUUID(),amountCents:1200,currency:"USD",receivedAt:new Date().toISOString()};
it("rejects external/live state, arbitrary provider data, refunds and invalid amount before touching any database",async()=>{
 const transaction=vi.fn();const store=createCommercialSettlementOutboxRehearsal({$transaction:transaction} as unknown as PrismaClient);
 for(const input of [{...capture,amountCents:0},{...capture,currency:"EUR"},{...capture,providerPaymentId:"pi_live"},{...capture,source:"LIVE"},{...capture,refundCents:10}])expect(await store.observe(scope,input)).toEqual({kind:"INVALID"});
 expect(await store.observe({...scope,attestation:"LIVE"},capture)).toEqual({kind:"DENIED"});
 expect(await store.recordCloseout(scope,{evidenceId:capture.eventId,revision:"bad",decision:"REVIEWED_SIMULATED_ACCEPTANCE_ONLY"})).toEqual({kind:"INVALID"});
 expect(await store.recordCloseout(scope,{evidenceId:capture.eventId,revision:"a".repeat(64),decision:"SEND"})).toEqual({kind:"INVALID"});
 expect(transaction).not.toHaveBeenCalled();
});
it("denies any database/actor/fixture outside the isolated guard, before writes",async()=>{
 const raw=vi.fn().mockResolvedValue([{ok:false}]),execute=vi.fn(),tx={$queryRaw:raw,$executeRaw:execute};
 const transaction=vi.fn(async (fn:(value:typeof tx)=>unknown)=>fn(tx));const store=createCommercialSettlementOutboxRehearsal({$transaction:transaction} as unknown as PrismaClient);
 expect(await store.observe(scope,capture)).toEqual({kind:"DENIED"});
 expect(await store.approve(scope,{evidenceId:capture.eventId})).toEqual({kind:"DENIED"});
 expect(await store.post(scope,{evidenceId:capture.eventId})).toEqual({kind:"DENIED"});
 expect(await store.recordNotice(scope,{evidenceId:capture.eventId,expectedDisposition:"READY_NOT_SENT",outcome:"SIMULATED_ACCEPTED"})).toEqual({kind:"DENIED"});
 expect(await store.previewCloseout(scope,{evidenceId:capture.eventId})).toEqual({kind:"DENIED"});
 expect(await store.recordCloseout(scope,{evidenceId:capture.eventId,revision:"a".repeat(64),decision:"ACKNOWLEDGED_EXCEPTION_NO_RETRY"})).toEqual({kind:"DENIED"});
 expect(execute).not.toHaveBeenCalled();
});
