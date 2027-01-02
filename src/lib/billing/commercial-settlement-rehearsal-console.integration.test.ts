import {randomUUID} from "node:crypto";
import {PrismaClient} from "@prisma/client";
import {afterAll,describe,expect,it} from "vitest";
import {commercialConsoleMode,commercialConsoleDatabaseUrl,runCommercialRehearsalConsole} from "./commercial-settlement-rehearsal-console";
import {correctionReason} from "./commercial-settlement-correction-rehearsal";
const url="postgresql://trace_qms_stripe_acceptance:local_acceptance_test_only@127.0.0.1:5433/trace_qms_stripe_acceptance_test";
const enabled=process.env.RUN_STRIPE_ACCEPTANCE_CONSOLE_INTEGRATION==="1"&&process.env.TRACE_QMS_STRIPE_ACCEPTANCE_DATABASE_URL===url;
describe.runIf(enabled)("detached synthetic commercial correction and report console",()=>{
 const db=new PrismaClient({datasourceUrl:commercialConsoleDatabaseUrl(url)!});
 afterAll(()=>db.$disconnect());
 async function fixture(){
  const f=await runCommercialRehearsalConsole(db,{action:"prepare",attestation:commercialConsoleMode});if(f.kind!=="PREPARED")throw Error("Expected fixture preparation");
  const id={evidenceId:f.capture.eventId};
  const call=(action:string,actor:keyof typeof f.actors,input:unknown)=>runCommercialRehearsalConsole(db,{attestation:commercialConsoleMode,action,scope:f.actors[actor],input});
  expect(await call("observe","observer",f.capture)).toMatchObject({kind:"RECORDED"});
  expect(await call("report","reporter",id)).toMatchObject({kind:"REPORTED",remainingCents:"1200",paymentCount:"0",closeout:null,correction:null});
  expect(await call("approve","approver",id)).toMatchObject({kind:"APPROVED"});
  const p=await call("post","poster",id);if(p.kind!=="POSTED")throw Error("Expected fixture posting");
  const event=(eventKind:string,effectKey=randomUUID(),amountCents=1200)=>({...id,eventId:randomUUID(),effectKey,eventKind,amountCents,currency:"USD"});
  const preview=async()=>{const r=await call("previewCorrection","correctionReviewer",id);if(r.kind!=="PREVIEW"||!("eventCount" in r))throw Error("Expected correction preview");return r;};
  const review=async(revision:string,decision:string)=>{const r=await call("reviewCorrection","correctionReviewer",{...id,revision,decision});if(r.kind!=="REVIEWED")throw Error("Expected review");return r.review;};
  const report=async()=>{const r=await call("report","reporter",id);if(r.kind!=="REPORTED")throw Error("Expected report");return r;};
  return {f,id,p,event,call,preview,review,report};
 }
 it("exercises the complete detached lifecycle with pending-to-terminal evidence, exact separate approval, atomic reversal, historical review, and late evidence",async()=>{
  const x=await fixture(),other=await fixture();
  expect(await x.call("report","poster",x.id)).toEqual({kind:"DENIED"});
  expect(await other.call("report","reporter",x.id)).toEqual({kind:"HELD"});
  expect(await x.call("recordNotice","notifier",{...x.id,expectedDisposition:"READY_NOT_SENT",outcome:"SIMULATED_ACCEPTED"})).toMatchObject({kind:"RECORDED"});
  const clean=await x.call("previewCloseout","closer",x.id);if(clean.kind!=="PREVIEW"||!("revision" in clean))throw Error("Expected clean closeout");
  expect(await x.call("recordCloseout","closer",{...x.id,revision:clean.revision,decision:"REVIEWED_SIMULATED_ACCEPTANCE_ONLY"})).toMatchObject({kind:"REVIEWED"});
  const pending=x.event("REFUND_PENDING");
  expect(await x.call("observeCorrection","poster",pending)).toEqual({kind:"DENIED"});
  expect(await x.call("observeCorrection","correctionObserver",pending)).toMatchObject({kind:"RECORDED",replayed:false});
  expect(await x.call("observeCorrection","correctionObserver",pending)).toMatchObject({kind:"RECORDED",replayed:true});
  expect(await x.call("observeCorrection","correctionObserver",{...pending,amountCents:1100})).toEqual({kind:"CONFLICT"});
  expect(await x.call("previewCloseout","closer",x.id)).toMatchObject({state:"HELD_CORRECTION_EVIDENCE",currentReview:null,history:[{revision:clean.revision}]});
  expect(await x.call("previewNotice","notifier",x.id)).toMatchObject({disposition:"HELD_CORRECTION_EVIDENCE"});
  const waiting=await x.preview();expect(waiting).toMatchObject({state:"HELD_PENDING_OR_NONLOSS",eventCount:1,recommendedDecision:"ACKNOWLEDGE_EXCEPTION_NO_EXECUTION"});
  const held=await x.review(waiting.revision,"ACKNOWLEDGE_EXCEPTION_NO_EXECUTION");
  expect(await x.call("executeCorrection","correctionExecutor",{...x.id,revision:waiting.revision,reviewId:held.id})).toEqual({kind:"HELD"});
  expect(await x.call("observeCorrection","correctionObserver",x.event("REFUND_SUCCEEDED",pending.effectKey))).toMatchObject({kind:"RECORDED"});
  const ready=await x.preview();expect(ready).toMatchObject({state:"READY_FULL_REVERSAL",remainingCents:"0",eventCount:2,effectCount:1,history:[{revision:waiting.revision}]});
  expect(await x.call("reviewCorrection","correctionReviewer",{...x.id,revision:waiting.revision,decision:"APPROVE_FULL_SYNTHETIC_REVERSAL"})).toEqual({kind:"STALE"});
  const review=await x.review(ready.revision,"APPROVE_FULL_SYNTHETIC_REVERSAL");
  const cmd={...x.id,revision:ready.revision,reviewId:review.id};
  expect(await x.call("executeCorrection","correctionReviewer",cmd)).toEqual({kind:"DENIED"});
  await expect(db.$executeRaw`INSERT INTO "CommercialPaymentReversal" ("paymentId","reason","createdByIdentityId") VALUES (${x.p.paymentId}::uuid,${correctionReason},${x.f.actors.correctionExecutor.identityId}::uuid)`).rejects.toThrow();
  // A valid-looking reservation alone cannot commit without the linked reversal/audit.
  const [expected]=await db.$queryRaw<{observationDigest:string}[]>`SELECT "observationDigest" FROM commercial_rehearsal_correction_snapshot(${x.id.evidenceId}::uuid,${x.f.customerAccountId}::uuid,${x.f.invoiceId}::uuid)`;
  await expect(db.$executeRaw`INSERT INTO "CommercialSettlementRehearsalCorrectionExecution" ("evidenceId","reviewId","reversalId","revision","observationDigest","executorIdentityId","executorMembershipId") VALUES (${x.id.evidenceId}::uuid,${review.id}::uuid,${randomUUID()}::uuid,${ready.revision},${expected.observationDigest},${x.f.actors.correctionExecutor.identityId}::uuid,${x.f.actors.correctionExecutor.membershipId}::uuid)`).rejects.toThrow();
  const result=await Promise.all([x.call("executeCorrection","correctionExecutor",cmd),x.call("executeCorrection","correctionExecutor",cmd)]);
  expect(result).toEqual(expect.arrayContaining([expect.objectContaining({kind:"REVERSED",replayed:false,deliveryEnabled:false,executionEnabled:false}),expect.objectContaining({kind:"REVERSED",replayed:true})]));
  expect(await x.report()).toMatchObject({remainingCents:"1200",paymentCount:"1",reversalCount:"1",creditCount:"0",closeout:{state:"HELD_LEDGER_CHANGED",reviewed:false},correction:{state:"REVERSED_SYNTHETIC",eventCount:2,paymentReversed:true}});
  expect(await x.call("post","poster",x.id)).toEqual({kind:"HELD"});
  expect(await x.call("observeCorrection","correctionObserver",x.event("DISPUTE_LOST"))).toMatchObject({kind:"RECORDED"});
  const late=await x.preview();expect(late).toMatchObject({state:"REVERSED_WITH_LATE_EVIDENCE",paymentReversed:true,eventCount:3,recommendedDecision:"ACKNOWLEDGE_EXCEPTION_NO_EXECUTION"});
  await x.review(late.revision,"ACKNOWLEDGE_EXCEPTION_NO_EXECUTION");
  expect(await x.call("executeCorrection","correctionExecutor",cmd)).toMatchObject({kind:"REVERSED",replayed:true,currentState:"REVERSED_WITH_LATE_EVIDENCE"});
  const report=await x.report();expect(report).toMatchObject({remainingCents:"1200",reversalCount:"1",correction:{state:"REVERSED_WITH_LATE_EVIDENCE",reviewed:true}});
  expect(await db.$queryRaw`SELECT "action" FROM "PlatformAuditEvent" WHERE "id"=${report.reportId}::uuid`).toEqual([{action:"invoice.payment.synthetic-reconciliation.reported"}]);
  await expect(db.$executeRaw`UPDATE "CommercialSettlementRehearsalCorrectionEvent" SET "amountCents"=1 WHERE "id"=${pending.eventId}::uuid`).rejects.toThrow();
  await expect(db.$executeRaw`DELETE FROM "CommercialSettlementRehearsalCorrectionReview" WHERE "id"=${review.id}::uuid`).rejects.toThrow();
 },30000);
 it("holds partial, non-loss, contradictory, overlapping and late-pending evidence without any financial write",async()=>{
  for(const scenario of [
    {kinds:["REFUND_SUCCEEDED"],amount:500,state:"HELD_PARTIAL",same:true},
    {kinds:["DISPUTE_OPEN","DISPUTE_WON"],amount:1200,state:"HELD_PENDING_OR_NONLOSS",same:true},
    {kinds:["DISPUTE_LOST","DISPUTE_WON"],amount:1200,state:"HELD_CONFLICT",same:true},
    {kinds:["REFUND_SUCCEEDED","DISPUTE_LOST"],amount:1200,state:"HELD_MULTIPLE_EFFECTS",same:false},
    {kinds:["REFUND_SUCCEEDED","REFUND_PENDING"],amount:1200,state:"HELD_CONFLICT",same:true},
  ]){
    const x=await fixture(),effect=randomUUID();
    for(const kind of scenario.kinds)expect(await x.call("observeCorrection","correctionObserver",x.event(kind,scenario.same?effect:randomUUID(),scenario.amount))).toMatchObject({kind:"RECORDED"});
    const p=await x.preview();expect(p).toMatchObject({state:scenario.state,recommendedDecision:"ACKNOWLEDGE_EXCEPTION_NO_EXECUTION"});
    expect(await x.call("reviewCorrection","correctionReviewer",{...x.id,revision:p.revision,decision:"APPROVE_FULL_SYNTHETIC_REVERSAL"})).toEqual({kind:"HELD"});
    const h=await x.review(p.revision,"ACKNOWLEDGE_EXCEPTION_NO_EXECUTION");
    expect(await x.call("executeCorrection","correctionExecutor",{...x.id,revision:p.revision,reviewId:h.id})).toEqual({kind:"HELD"});
    expect(await x.call("recordNotice","notifier",{...x.id,expectedDisposition:"READY_NOT_SENT",outcome:"SIMULATED_ACCEPTED"})).toEqual({kind:"STALE"});
    expect(await x.call("recordNotice","notifier",{...x.id,expectedDisposition:"HELD_CORRECTION_EVIDENCE",outcome:"HELD_CORRECTION_EVIDENCE"})).toMatchObject({kind:"RECORDED"});
    expect(await x.report()).toMatchObject({remainingCents:"0",paymentCount:"1",reversalCount:"0"});
  }
 },30000);
 it("requires current grants and accounting-clear revision, rejects cross-fixture effects and incomplete event audits",async()=>{
  const x=await fixture(),other=await fixture(),e=x.event("DISPUTE_LOST");
  await expect(db.$executeRaw`INSERT INTO "CommercialSettlementRehearsalCorrectionEvent" ("id","evidenceId","effectKey","eventKind","amountCents","currency","observerIdentityId","observerMembershipId") VALUES (${e.eventId}::uuid,${x.id.evidenceId}::uuid,${e.effectKey}::uuid,'DISPUTE_LOST',1200,'USD',${x.f.actors.correctionObserver.identityId}::uuid,${x.f.actors.correctionObserver.membershipId}::uuid)`).rejects.toThrow();
  expect(await x.call("observeCorrection","correctionObserver",e)).toMatchObject({kind:"RECORDED"});
  expect(await other.call("observeCorrection","correctionObserver",other.event("DISPUTE_OPEN",e.effectKey))).toMatchObject({kind:"HELD_OR_UNAVAILABLE"});
  const preview=await x.preview(),review=await x.review(preview.revision,"APPROVE_FULL_SYNTHETIC_REVERSAL");
  const cmd={...x.id,revision:preview.revision,reviewId:review.id};
  await db.$executeRaw`UPDATE "PlatformMembership" SET "status"='INACTIVE' WHERE "id"=${x.f.actors.correctionObserver.membershipId}::uuid`;
  expect(await x.call("executeCorrection","correctionExecutor",cmd)).toEqual({kind:"HELD_OR_UNAVAILABLE"});
  await db.$executeRaw`UPDATE "PlatformMembership" SET "status"='ACTIVE' WHERE "id"=${x.f.actors.correctionObserver.membershipId}::uuid`;
  await db.$executeRaw`UPDATE "PlatformMembership" SET "status"='INACTIVE' WHERE "id"=${x.f.actors.correctionReviewer.membershipId}::uuid`;
  expect(await x.call("executeCorrection","correctionExecutor",cmd)).toEqual({kind:"DENIED"});
  await db.$executeRaw`UPDATE "PlatformMembership" SET "status"='ACTIVE' WHERE "id"=${x.f.actors.correctionReviewer.membershipId}::uuid`;
  const connection=randomUUID();
  await db.$executeRaw`INSERT INTO "CommercialAccountingConnection" ("id","provider","environment","realmId") VALUES (${connection}::uuid,'QUICKBOOKS_ONLINE','SANDBOX',${connection})`;
  await db.$executeRaw`INSERT INTO "CommercialAccountingSyncJob" ("connectionId","operation","sourceKey","status") VALUES (${connection}::uuid,'INVOICE_EXPORT',${x.f.invoiceId},'PENDING')`;
  expect(await x.call("executeCorrection","correctionExecutor",cmd)).toEqual({kind:"STALE"});
  expect(await x.preview()).toMatchObject({state:"HELD_LEDGER_OR_ACCOUNTING",currentReview:null,accountingConflict:true});
  expect(await x.report()).toMatchObject({remainingCents:"0",paymentCount:"1",reversalCount:"0"});
 },30000);
});
