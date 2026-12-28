import type {PrismaClient} from "@prisma/client";
import {describe,expect,it,vi} from "vitest";
import {adjustmentAttestation,adjustmentCommand,adjustmentGrants,adjustmentRecoveryInput,projectSyntheticAdjustment,runAccountingAdjustmentRehearsal} from "./commercial-accounting-adjustment-rehearsal";
import {commercialConsoleCommand,commercialConsoleDatabaseUrl,commercialConsoleMode} from "./commercial-settlement-rehearsal-console";
const id="11111111-1111-4111-8111-111111111111",revision="a".repeat(64);
const scope={fixtureId:id,customerAccountId:id,invoiceId:id,identityId:id,membershipId:id,attestation:adjustmentAttestation};
const proposal={proposalId:id,expectedSequence:0,revision,strategy:"REVERSE_AND_REPLACE",replacementCents:250,reason:"Synthetic correction",confirmed:true};
describe("isolated local accounting adjustment command",()=>{
  it("projects only a small exact fixture, using compensating rather than destructive entries",()=>{
    expect(projectSyntheticAdjustment(800,400,250)).toEqual({beforeCents:800,afterCents:950});
    expect(projectSyntheticAdjustment(800,400,0)).toEqual({beforeCents:800,afterCents:1200});
    expect(projectSyntheticAdjustment(0,1200,1200)).toBeNull();
    for(const args of [[700,400,250],[800,400,1201],[800,400,-1],[800,400,400],[800,400,1.5]])expect(projectSyntheticAdjustment(args[0],args[1],args[2])).toBeNull();
  });
  it("uses six separate grants and a distinct strict attestation",()=>{
    expect(new Set(Object.values(adjustmentGrants)).size).toBe(6);
    const base={action:"proposeAdjustment",attestation:adjustmentAttestation,scope,input:proposal};
    expect(commercialConsoleCommand.safeParse(base).success).toBe(true);
    for(const invalid of [{...base,attestation:commercialConsoleMode},{...base,scope:{...scope,invoiceId:"not-an-invoice"}},
      {...base,input:{...proposal,confirmed:false}},{...base,input:{...proposal,providerId:id}},
      {...base,input:{...proposal,strategy:"REVERSE_ONLY"}},{...base,input:{...proposal,revision:"fake"}}])expect(adjustmentCommand.safeParse(invalid).success).toBe(false);
  });
  it("rejects fixture injection and all production-shaped or provider input before database use",async()=>{
    const transaction=vi.fn(),db={$transaction:transaction} as unknown as PrismaClient;
    const prepare={action:"prepareAdjustment",attestation:adjustmentAttestation,input:{kind:"PAYMENT",originalCents:100}};
    expect(adjustmentCommand.safeParse(prepare).success).toBe(true);
    expect(await runAccountingAdjustmentRehearsal(db,{...prepare,input:{...prepare.input,customerAccountId:id}})).toEqual({kind:"DENIED"});
    expect(await runAccountingAdjustmentRehearsal(db,{...prepare,input:{...prepare.input,originalCents:1201}})).toEqual({kind:"DENIED"});
    expect(transaction).not.toHaveBeenCalled();
    expect(commercialConsoleDatabaseUrl("postgresql://trace_qms_stripe_acceptance:test@127.0.0.1:5433/other")).toBeNull();
  });
  it("accepts only exact synthetic recovery identity, revision and confirmation; cannot request retries",()=>{
    const input={recoveryId:id,requestedExecutionId:id,requestedProposalId:id,requestedDecisionId:id,requestedRevision:revision,
      requestedExecutorIdentityId:id,requestedExecutorMembershipId:id,reason:"Synthetic recovery",confirmed:true};
    expect(adjustmentRecoveryInput.safeParse(input).success).toBe(true);
    expect(commercialConsoleCommand.safeParse({action:"recoverAdjustment",attestation:adjustmentAttestation,scope,input}).success).toBe(true);
    for(const v of [{...input,automaticRetry:true},{...input,confirmed:false},{...input,requestedRevision:"stale"},{...input,requestedExecutorMembershipId:"bad"}]){
      expect(adjustmentRecoveryInput.safeParse(v).success).toBe(false);
    }
  });
  it("does not seed an ordinary database",async()=>{
    const query=vi.fn().mockResolvedValue([{ok:false}]),create=vi.fn();
    const db={$transaction:async(fn:(tx:unknown)=>unknown)=>fn({$queryRaw:query,organization:{create}})} as unknown as PrismaClient;
    expect(await runAccountingAdjustmentRehearsal(db,{action:"prepareAdjustment",attestation:adjustmentAttestation,input:{kind:"CREDIT",originalCents:100}})).toEqual({kind:"DENIED"});
    expect(create).not.toHaveBeenCalled();
  });
});
