import {randomUUID} from "node:crypto";
import {PrismaClient} from "@prisma/client";
import {afterAll,describe,expect,it} from "vitest";
import {adjustmentAttestation,adjustmentReason} from "./commercial-accounting-adjustment-rehearsal";
import {runCommercialRehearsalConsole} from "./commercial-settlement-rehearsal-console";
const url="postgresql://trace_qms_stripe_acceptance:local_acceptance_test_only@127.0.0.1:5433/trace_qms_stripe_acceptance_test";
const enabled=process.env.RUN_STRIPE_ACCEPTANCE_CONSOLE_INTEGRATION==="1"&&process.env.TRACE_QMS_STRIPE_ACCEPTANCE_DATABASE_URL===url;
describe.runIf(enabled)("isolated synthetic local accounting adjustments",()=>{
  const db=new PrismaClient({datasourceUrl:url});
  afterAll(()=>db.$disconnect());
  async function fixture(kind:"PAYMENT"|"CREDIT",originalCents:number){
    const f=await runCommercialRehearsalConsole(db,{action:"prepareAdjustment",attestation:adjustmentAttestation,input:{kind,originalCents}});
    if(f.kind!=="ADJUSTMENT_PREPARED")throw Error("Expected isolated adjustment fixture");
    const call=(action:string,actor:keyof typeof f.actors,input:unknown)=>runCommercialRehearsalConsole(db,{action,attestation:adjustmentAttestation,scope:f.actors[actor],input});
    const preview=async()=>{const p=await call("previewAdjustment","report",{});if(p.kind!=="ADJUSTMENT_PREVIEW")throw Error("Expected preview");return p;};
    const reason="Synthetic test evidence",snapshot=(await preview()).snapshot;
    const proposal=(expectedSequence:number,replacementCents:number)=>({proposalId:randomUUID(),expectedSequence,revision:snapshot.revision,
      strategy:replacementCents?"REVERSE_AND_REPLACE":"REVERSE_ONLY",replacementCents,reason,confirmed:true});
    const decision=(proposalId:string,kind:string)=>({proposalId,decisionId:randomUUID(),revision:snapshot.revision,decision:kind,reason,confirmed:true});
    const execute=(proposalId:string,decisionId:string)=>({proposalId,decisionId,revision:snapshot.revision,executionId:randomUUID(),confirmed:true});
    return {f,call,preview,snapshot,proposal,decision,execute,reason};
  }
  it("enforces review, revocation, actor isolation, append-only exact payment replacement and replay",async()=>{
    const x=await fixture("PAYMENT",400),other=await fixture("CREDIT",100);
    expect(x.snapshot).toMatchObject({state:"READY",balanceCents:"800",paymentCount:1,reversalCount:0});
    await expect(db.$executeRaw`INSERT INTO "CommercialPaymentReversal" ("id","paymentId","reason","createdByIdentityId") VALUES (${randomUUID()}::uuid,${x.f.originalPaymentId}::uuid,${adjustmentReason},${x.f.actors.execute.identityId}::uuid)`).rejects.toThrow();
    await expect(db.$executeRaw`INSERT INTO "CommercialPayment" ("invoiceId","amountCents","receivedAt","method","reference","reason","createdByIdentityId") VALUES (${x.f.invoiceId}::uuid,1,CURRENT_TIMESTAMP,'OTHER','untagged',${adjustmentReason},${x.f.actors.seed.identityId}::uuid)`).rejects.toThrow();
    const connection=randomUUID();
    await db.$executeRaw`INSERT INTO "CommercialAccountingConnection" ("id","provider","environment","realmId") VALUES (${connection}::uuid,'QUICKBOOKS_ONLINE','SANDBOX',${connection})`;
    await expect(db.$executeRaw`INSERT INTO "CommercialAccountingCustomerMap" ("connectionId","customerAccountId","externalCustomerId") VALUES (${connection}::uuid,${x.f.customerAccountId}::uuid,'synthetic-link')`).rejects.toThrow();
    const p=x.proposal(0,250),d=x.decision(p.proposalId,"APPROVE");
    expect(await x.call("proposeAdjustment","prepare",{...p,revision:"0".repeat(64)})).toEqual({kind:"STALE"});
    expect(await x.call("proposeAdjustment","review",p)).toEqual({kind:"DENIED"});
    expect(await x.call("proposeAdjustment","prepare",p)).toMatchObject({kind:"ADJUSTMENT_PROPOSED",proposal:{beforeCents:800,afterCents:950},replayed:false});
    expect(await x.call("proposeAdjustment","prepare",p)).toMatchObject({kind:"ADJUSTMENT_PROPOSED",replayed:true});
    expect(await x.call("proposeAdjustment","prepare",{...p,replacementCents:251})).toEqual({kind:"CONFLICT"});
    expect(await other.call("decideAdjustment","review",d)).toEqual({kind:"STALE"});
    expect(await x.call("decideAdjustment","prepare",d)).toEqual({kind:"DENIED"});
    expect(await x.call("decideAdjustment","review",d)).toMatchObject({kind:"ADJUSTMENT_DECIDED"});
    const revoke={decisionId:d.decisionId,revocationId:randomUUID(),reason:x.reason,confirmed:true};
    expect(await x.call("revokeAdjustment","review",revoke)).toMatchObject({kind:"ADJUSTMENT_REVOKED"});
    expect(await x.call("executeAdjustment","execute",x.execute(p.proposalId,d.decisionId))).toEqual({kind:"HELD"});
    const p2=x.proposal(1,250),d2=x.decision(p2.proposalId,"APPROVE"),e=x.execute(p2.proposalId,d2.decisionId);
    expect(await x.call("proposeAdjustment","prepare",p2)).toMatchObject({kind:"ADJUSTMENT_PROPOSED"});
    expect(await x.call("decideAdjustment","review",d2)).toMatchObject({kind:"ADJUSTMENT_DECIDED"});
    await expect(db.$executeRaw`INSERT INTO "CommercialSyntheticAdjustmentExecution" ("id","fixtureId","proposalId","decisionId","revision","beforeCents","afterCents","paymentReversalId","replacementPaymentId","actorIdentityId","actorMembershipId") VALUES (${e.executionId}::uuid,${x.f.fixtureId}::uuid,${p2.proposalId}::uuid,${d2.decisionId}::uuid,${e.revision},800,950,${randomUUID()}::uuid,${randomUUID()}::uuid,${x.f.actors.execute.identityId}::uuid,${x.f.actors.execute.membershipId}::uuid)`).rejects.toThrow();
    await db.$executeRaw`UPDATE "PlatformMembership" SET "status"='INACTIVE' WHERE "id"=${x.f.actors.review.membershipId}::uuid`;
    expect(await x.call("executeAdjustment","execute",e)).toEqual({kind:"DENIED"});
    await db.$executeRaw`UPDATE "PlatformMembership" SET "status"='ACTIVE' WHERE "id"=${x.f.actors.review.membershipId}::uuid`;
    const concurrent=await Promise.all([x.call("executeAdjustment","execute",e),x.call("executeAdjustment","execute",e)]);
    expect(concurrent).toEqual([expect.objectContaining({kind:"ADJUSTMENT_EXECUTED",snapshot:expect.objectContaining({balanceCents:"950",paymentCount:2,reversalCount:1})}),expect.objectContaining({kind:"ADJUSTMENT_EXECUTED"})]);
    expect(concurrent.map(c=>"replayed" in c&&c.replayed).sort()).toEqual([false,true]);
    const after=await x.preview();
    const verify={executionId:e.executionId,verificationId:randomUUID(),revision:after.snapshot.revision,reason:x.reason,confirmed:true};
    expect(await x.call("verifyAdjustment","execute",verify)).toEqual({kind:"DENIED"});
    expect(await x.call("verifyAdjustment","verify",verify)).toMatchObject({kind:"ADJUSTMENT_VERIFIED",verification:{balanceCents:950}});
    expect(await x.call("verifyAdjustment","verify",verify)).toMatchObject({kind:"ADJUSTMENT_VERIFIED",replayed:true});
    const report=await x.call("reportAdjustment","report",{});
    expect(report).toMatchObject({kind:"ADJUSTMENT_REPORTED",verificationCurrent:true,livePaymentsEnabled:false,providerRequestsMade:false,deliveryEnabled:false,snapshot:{balanceCents:"950",paymentCount:2,reversalCount:1}});
    if(report.kind!=="ADJUSTMENT_REPORTED")throw Error("Expected adjustment report");
    expect(await db.$queryRaw`SELECT "action" FROM "PlatformAuditEvent" WHERE "id"=${report.reportId}::uuid`).toEqual([{action:"accounting.synthetic-adjustment.reported"}]);
    await expect(db.$executeRaw`UPDATE "CommercialSyntheticAdjustmentExecution" SET "afterCents"=1 WHERE "id"=${e.executionId}::uuid`).rejects.toThrow();
    await expect(db.$executeRaw`DELETE FROM "CommercialSyntheticAdjustmentVerification" WHERE "id"=${verify.verificationId}::uuid`).rejects.toThrow();
    expect(await db.$queryRaw`SELECT count(*)::integer AS n FROM "PlatformAuditEvent" WHERE "action"='accounting.synthetic-adjustment.executed' AND "entityId"=${e.executionId}::uuid`).toEqual([{n:1}]);
  },30000);
  it("supports credit reversal-only and replacement after withdrawn or returned proposals without overwriting the original",async()=>{
    for(const replacement of [0,700]){
      const x=await fixture("CREDIT",500),p=x.proposal(0,replacement);
      expect(await x.call("proposeAdjustment","prepare",p)).toMatchObject({kind:"ADJUSTMENT_PROPOSED"});
      expect(await x.call("decideAdjustment","prepare",x.decision(p.proposalId,"WITHDRAW"))).toMatchObject({kind:"ADJUSTMENT_DECIDED"});
      const p2=x.proposal(1,replacement);
      expect(await x.call("proposeAdjustment","prepare",p2)).toMatchObject({kind:"ADJUSTMENT_PROPOSED"});
      expect(await x.call("decideAdjustment","review",x.decision(p2.proposalId,"RETURN"))).toMatchObject({kind:"ADJUSTMENT_DECIDED"});
      const p3=x.proposal(2,replacement),d=x.decision(p3.proposalId,"APPROVE");
      expect(await x.call("proposeAdjustment","prepare",p3)).toMatchObject({kind:"ADJUSTMENT_PROPOSED"});
      expect(await x.call("decideAdjustment","review",d)).toMatchObject({kind:"ADJUSTMENT_DECIDED"});
      const e=x.execute(p3.proposalId,d.decisionId);
      expect(await x.call("executeAdjustment","execute",e)).toMatchObject({kind:"ADJUSTMENT_EXECUTED",snapshot:{balanceCents:String(1200-replacement),creditCount:replacement?2:1,paymentCount:0,reversalCount:1}});
      const after=await x.preview();
      expect(await x.call("verifyAdjustment","verify",{executionId:e.executionId,verificationId:randomUUID(),revision:after.snapshot.revision,reason:x.reason,confirmed:true})).toMatchObject({kind:"ADJUSTMENT_VERIFIED"});
      expect(await db.$queryRaw`SELECT "amountCents" FROM "CommercialInvoiceCredit" WHERE "id"=${x.f.originalCreditId}::uuid`).toEqual([{amountCents:500}]);
    }
  },30000);
});
