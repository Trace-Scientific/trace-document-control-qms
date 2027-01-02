import {randomUUID} from "node:crypto";
import type {PrismaClient} from "@prisma/client";
import {expect,it,vi} from "vitest";
import {commercialConsoleCommand,commercialConsoleDatabaseUrl,commercialConsoleMode,runCommercialRehearsalConsole} from "./commercial-settlement-rehearsal-console";
import {createCommercialSettlementCorrectionRehearsal} from "./commercial-settlement-correction-rehearsal";
import {rehearsalAttestation} from "./commercial-settlement-outbox-rehearsal";
const url="postgresql://trace_qms_stripe_acceptance:synthetic@127.0.0.1:5433/trace_qms_stripe_acceptance_test";
const scope={customerAccountId:randomUUID(),invoiceId:randomUUID(),identityId:randomUUID(),membershipId:randomUUID(),attestation:rehearsalAttestation};
const event={evidenceId:randomUUID(),eventId:randomUUID(),effectKey:randomUUID(),eventKind:"REFUND_SUCCEEDED",currency:"USD",amountCents:1200};
it("requires the explicit loopback fixture URL and strict command attestation",async()=>{
  expect(commercialConsoleDatabaseUrl(url)).toBe(url);
  for(const v of [undefined,url+"?schema=public",url+"#x",url.replace("127.0.0.1","localhost"),url.replace("127.0.0.1","remote.invalid"),url.replace("trace_qms_stripe_acceptance_test","production"),url.replace("trace_qms_stripe_acceptance:","postgres:"),url.replace(":5433","")])expect(commercialConsoleDatabaseUrl(v)).toBeNull();
  const $queryRaw=vi.fn();const db={$queryRaw} as unknown as PrismaClient;
  for(const input of [{action:"prepare",attestation:"LIVE"},{action:"prepare",attestation:commercialConsoleMode,contacts:["real@example.com"]},{action:"refund",scope,input:event,attestation:commercialConsoleMode},{action:"executeCorrection",scope,input:event,attestation:commercialConsoleMode,providerKey:"live"}]){
    expect(commercialConsoleCommand.safeParse(input).success).toBe(false);expect(await runCommercialRehearsalConsole(db,input)).toEqual({kind:"DENIED"});
  }
  expect($queryRaw).not.toHaveBeenCalled();
  $queryRaw.mockResolvedValue([{ok:false}]);expect(await runCommercialRehearsalConsole(db,{action:"prepare",attestation:commercialConsoleMode})).toEqual({kind:"DENIED"});
});
it("rejects provider identifiers, fabricated timestamps, invalid amounts, and executable live actions before opening a transaction",async()=>{
  const $transaction=vi.fn();const service=createCommercialSettlementCorrectionRehearsal({$transaction} as unknown as PrismaClient);
  for(const v of [{...event,providerPaymentId:"pi_live"},{...event,receivedAt:new Date().toISOString()},{...event,amountCents:0},{...event,currency:"EUR"},{...event,eventKind:"SEND_REFUND"}])expect(await service.observe(scope,v)).toEqual({kind:"INVALID"});
  expect(await service.observe({...scope,attestation:"LIVE"},event)).toEqual({kind:"DENIED"});
  expect(await service.execute(scope,{evidenceId:event.evidenceId,revision:"invalid",reviewId:randomUUID()})).toEqual({kind:"INVALID"});
  expect(await service.review(scope,{evidenceId:event.evidenceId,revision:"a".repeat(64),decision:"EXECUTE_PROVIDER_REFUND"})).toEqual({kind:"INVALID"});
  expect($transaction).not.toHaveBeenCalled();
});
