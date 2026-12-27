import {randomUUID} from "node:crypto";
import {PrismaClient} from "@prisma/client";
import {afterAll,describe,expect,it} from "vitest";
import {createCommercialSettlementOutboxRehearsal,rehearsalAttestation,rehearsalReason} from "./commercial-settlement-outbox-rehearsal";
import {localAcceptanceDatabaseUrl} from "./stripe-sandbox-acceptance-console";

const url="postgresql://trace_qms_stripe_acceptance:local_acceptance_test_only@127.0.0.1:5433/trace_qms_stripe_acceptance_test";
const enabled=process.env.RUN_STRIPE_ACCEPTANCE_CONSOLE_INTEGRATION==="1"&&process.env.TRACE_QMS_STRIPE_ACCEPTANCE_DATABASE_URL===url;
const keys=["observe","approve","post","notice"].map(s=>"platform.billing.settlement.rehearse."+s);
const contact=(email:string,purpose="PRIMARY")=>({name:"Synthetic",email,phone:null,purpose});
const defaultContacts=[contact("fixture@example.invalid"),contact("FIXTURE@example.invalid","ACCOUNTS_PAYABLE"),contact("copy@example.invalid","INVOICE_COPY")];
describe.runIf(enabled)("production-shaped settlement/outbox only on separate synthetic commercial fixtures",()=>{
 const db=new PrismaClient({datasourceUrl:localAcceptanceDatabaseUrl(url)!});
 const service=createCommercialSettlementOutboxRehearsal(db);
 afterAll(()=>db.$disconnect());
 async function fixture(contacts:object[]=defaultContacts){
  const account=randomUUID(),subscription=randomUUID(),product=randomUUID(),plan=randomUUID(),version=randomUUID(),invoice=randomUUID();
  const org=await db.organization.create({data:{loginCode:"commercial-rehearsal-"+account,legalName:rehearsalReason,displayName:rehearsalReason}});
  await db.$executeRaw`INSERT INTO "CustomerAccount" ("id","organizationId","accountCode","legalName","displayName","status","updatedAt") VALUES (${account}::uuid,${org.id}::uuid,${account},${rehearsalReason},${rehearsalReason},'ACTIVE',now())`;
  const actor=async(label:string,permissions:string[])=>{
    const u=await db.user.create({data:{organizationId:org.id,email:label+"-"+account+"@example.invalid",firstName:"Synthetic",lastName:label,status:"ACTIVE"}});
    const i=randomUUID(),m=randomUUID(),r=randomUUID();
    await db.$executeRaw`INSERT INTO "PlatformIdentity" ("id","sourceUserId","status","updatedAt") VALUES (${i}::uuid,${u.id}::uuid,'ACTIVE',now())`;
    await db.$executeRaw`INSERT INTO "PlatformMembership" ("id","identityId","status","updatedAt") VALUES (${m}::uuid,${i}::uuid,'ACTIVE',now())`;
    await db.$executeRaw`INSERT INTO "PlatformRole" ("id","name","updatedAt") VALUES (${r}::uuid,${label+account},now())`;
    for(const key of permissions)await db.$executeRaw`INSERT INTO "PlatformRolePermission" ("roleId","permissionId") SELECT ${r}::uuid,"id" FROM "PlatformPermission" WHERE "key"=${key}`;
    await db.$executeRaw`INSERT INTO "PlatformMembershipRole" ("membershipId","roleId") VALUES (${m}::uuid,${r}::uuid)`;
    return {customerAccountId:account,invoiceId:invoice,identityId:i,membershipId:m,attestation:rehearsalAttestation};
  };
  const observer=await actor("observer",keys),reviewer=await actor("reviewer",keys),poster=await actor("poster",keys),notifier=await actor("notifier",[keys[3]]);
  await db.$executeRaw`INSERT INTO "Product" ("id","code","name") VALUES (${product}::uuid,${product},${rehearsalReason})`;
  await db.$executeRaw`INSERT INTO "Plan" ("id","productId","code","name") VALUES (${plan}::uuid,${product}::uuid,${plan},${rehearsalReason})`;
  await db.$executeRaw`INSERT INTO "PlanVersion" ("id","planId","version","status","billingCadence","currency","baseAmountCents","includedFullUsers") VALUES (${version}::uuid,${plan}::uuid,1,'ACTIVE','MONTHLY','USD',1200,10)`;
  await db.$executeRaw`INSERT INTO "Subscription" ("id","customerAccountId","planVersionId","status","startsAt","endsAt") VALUES (${subscription}::uuid,${account}::uuid,${version}::uuid,'ACTIVE',now()-interval '90 days',now()+interval '180 days')`;
  await db.$executeRaw`INSERT INTO "CommercialInvoice" ("id","subscriptionId","customerAccountId","periodStartsAt","periodEndsAt","currency","baseAmountCents","createdByIdentityId","reason") VALUES (${invoice}::uuid,${subscription}::uuid,${account}::uuid,now()-interval '30 days',now(),'USD',1200,${observer.identityId}::uuid,${rehearsalReason})`;
  await db.$executeRaw`UPDATE "CommercialInvoice" SET "status"='ISSUED',"issuedAt"=now(),"dueAt"=now()+interval '30 days' WHERE "id"=${invoice}::uuid`;
  if(contacts.length)await db.$executeRaw`INSERT INTO "ClientBillingContacts" ("customerAccountId","contacts","version") VALUES (${account}::uuid,${JSON.stringify(contacts)}::jsonb,1)`;
  const capture={eventId:randomUUID(),paymentKey:randomUUID(),amountCents:1200,currency:"USD",receivedAt:new Date(Date.now()-1000).toISOString()};
  const id={evidenceId:capture.eventId};
  const balance=async()=>{const [row]=await db.$queryRaw<{remaining:bigint;payments:bigint}[]>`SELECT commercial_invoice_remaining(${invoice}::uuid) AS "remaining",(SELECT count(*) FROM "CommercialPayment" WHERE "invoiceId"=${invoice}::uuid) AS "payments"`;return row;};
  const ready=async()=>{
    expect(await service.observe(observer,capture)).toMatchObject({kind:"RECORDED",replayed:false});
    expect(await service.approve(reviewer,id)).toMatchObject({kind:"APPROVED",replayed:false});
  };
  return {observer,reviewer,poster,notifier,capture,id,account,invoice,balance,ready};
 }
 it("posts exactly once with separate observer, reviewer and poster; creates attributable audit and immutable no-delivery outbox atomically",async()=>{
  const f=await fixture(),other=await fixture();
  expect(await service.observe({...f.observer,attestation:"LIVE"},f.capture)).toEqual({kind:"DENIED"});
  expect(await service.observe(f.observer,{...f.capture,amountCents:1199})).toEqual({kind:"HELD"});
  await f.ready();
  expect(await service.observe(f.observer,f.capture)).toMatchObject({kind:"RECORDED",replayed:true});
  expect(await service.observe(f.observer,{...f.capture,paymentKey:randomUUID()})).toEqual({kind:"CONFLICT"});
  expect(await service.approve(f.observer,f.id)).toEqual({kind:"DENIED"});
  expect(await service.approve(f.reviewer,f.id)).toMatchObject({kind:"APPROVED",replayed:true});
  expect(await service.post(other.poster,f.id)).toEqual({kind:"DENIED"});
  expect(await service.post(f.reviewer,f.id)).toEqual({kind:"DENIED"});
  // Direct SQL cannot commit a tagged payment without the posting, notice and
  // audit, even with a genuine approval and otherwise exact fixture amount.
  await expect(db.$executeRaw`INSERT INTO "CommercialPayment" ("invoiceId","amountCents","receivedAt","method","reference","reason","createdByIdentityId")
    VALUES (${f.invoice}::uuid,1200,${new Date(f.capture.receivedAt)},'CARD',${"synthetic-online-settlement:"+f.capture.eventId},${rehearsalReason},${f.poster.identityId}::uuid)`).rejects.toThrow();
  expect(await f.balance()).toEqual({remaining:1200n,payments:0n});
  const posts=await Promise.all([service.post(f.poster,f.id),service.post(f.poster,f.id)]);
  expect(posts).toEqual(expect.arrayContaining([expect.objectContaining({kind:"POSTED",replayed:false}),expect.objectContaining({kind:"POSTED",replayed:true})]));
  const payment=(posts.find(r=>r.kind==="POSTED"));if(payment?.kind!=="POSTED")throw Error("Missing posting");
  expect(payment.notice).toMatchObject({initialState:"READY_NOT_SENT",recipientCount:1,outcome:null});
  expect(await f.balance()).toEqual({remaining:0n,payments:1n});
  const [audit]=await db.$queryRaw<{count:bigint}[]>`SELECT count(*) FROM "PlatformAuditEvent" WHERE "entityId"=${payment.paymentId}::uuid AND "action"='invoice.payment.synthetic-settlement-rehearsal'`;
  expect(audit.count).toBe(1n);
  expect(await service.previewNotice(f.notifier,f.id)).toMatchObject({kind:"PREVIEW",deliveryEnabled:false,independent:true,disposition:"READY_NOT_SENT"});
  const confirm={...f.id,expectedDisposition:"READY_NOT_SENT",outcome:"SIMULATED_UNKNOWN"};
  expect(await service.recordNotice(f.poster,confirm)).toEqual({kind:"DENIED"});
  expect(await Promise.all([service.recordNotice(f.notifier,confirm),service.recordNotice(f.notifier,confirm)])).toEqual(expect.arrayContaining([expect.objectContaining({kind:"RECORDED",replayed:false,deliveryEnabled:false}),expect.objectContaining({kind:"RECORDED",replayed:true,deliveryEnabled:false})]));
  expect(await service.recordNotice(f.notifier,{...confirm,outcome:"SIMULATED_ACCEPTED"})).toEqual({kind:"CONFLICT"});
  await expect(db.$executeRaw`DELETE FROM "CommercialSettlementRehearsalNotice" WHERE "evidenceId"=${f.id.evidenceId}::uuid`).rejects.toThrow();
  await expect(db.$executeRaw`UPDATE "CommercialSettlementRehearsalEvidence" SET "amountCents"=200 WHERE "id"=${f.id.evidenceId}::uuid`).rejects.toThrow();
 },30000);
 it("holds changed contacts and revoked approvals, suppresses missing or non-synthetic recipients, and detects reversal",async()=>{
  const f=await fixture();
  await f.ready();
  await db.$executeRaw`UPDATE "PlatformMembership" SET "status"='INACTIVE' WHERE "id"=${f.reviewer.membershipId}::uuid`;
  expect(await service.post(f.poster,f.id)).toEqual({kind:"DENIED"});
  expect(await f.balance()).toEqual({remaining:1200n,payments:0n});
  await db.$executeRaw`UPDATE "PlatformMembership" SET "status"='ACTIVE' WHERE "id"=${f.reviewer.membershipId}::uuid`;
  expect(await service.post(f.poster,f.id)).toMatchObject({kind:"POSTED"});
  await db.$executeRaw`UPDATE "ClientBillingContacts" SET "contacts"=${JSON.stringify([contact("replacement@example.invalid")])}::jsonb,"version"="version"+1 WHERE "customerAccountId"=${f.account}::uuid`;
  expect(await service.previewNotice(f.notifier,f.id)).toMatchObject({disposition:"HELD_CONTACT_CHANGED"});
  expect(await service.recordNotice(f.notifier,{...f.id,expectedDisposition:"READY_NOT_SENT",outcome:"SIMULATED_ACCEPTED"})).toEqual({kind:"STALE"});
  expect(await service.recordNotice(f.notifier,{...f.id,expectedDisposition:"HELD_CONTACT_CHANGED",outcome:"HELD_CONTACT_CHANGED"})).toMatchObject({kind:"RECORDED",deliveryEnabled:false});
  for(const contacts of [[],[contact("not-a-synthetic-recipient@example.com")]]){
    const held=await fixture(contacts);await held.ready();
    expect(await service.post(held.poster,held.id)).toMatchObject({kind:"POSTED",notice:{recipientCount:0,initialState:contacts.length?"HELD_INVALID_CONTACT":"SUPPRESSED_NO_CONTACT"}});
    expect(await service.previewNotice(held.notifier,held.id)).toMatchObject({disposition:"SUPPRESSED"});
  }
  const reversed=await fixture();await reversed.ready();
  const p=await service.post(reversed.poster,reversed.id);if(p.kind!=="POSTED")throw Error("Expected posting");
  await db.$executeRaw`INSERT INTO "CommercialPaymentReversal" ("paymentId","reason","createdByIdentityId") VALUES (${p.paymentId}::uuid,${rehearsalReason},${reversed.observer.identityId}::uuid)`;
  expect(await service.post(reversed.poster,reversed.id)).toEqual({kind:"HELD"});
  expect(await service.previewNotice(reversed.notifier,reversed.id)).toMatchObject({disposition:"HELD_PAYMENT_REVERSED"});
 },30000);
 it("keeps a changed commercial invoice and enrolled Stripe sandbox fixture outside this settlement path",async()=>{
  const f=await fixture();
  await db.$executeRaw`INSERT INTO "CommercialPayment" ("invoiceId","amountCents","receivedAt","method","reference","reason","createdByIdentityId") VALUES (${f.invoice}::uuid,100,now()-interval '1 minute','ACH',${randomUUID()},${rehearsalReason},${f.observer.identityId}::uuid)`;
  expect(await service.observe(f.observer,{...f.capture,amountCents:1100})).toEqual({kind:"HELD"});
  const enrolled=await fixture();
  await db.$executeRaw`INSERT INTO "HostedSandboxEnrollment" ("provider","providerAccountId","customerAccountId") VALUES ('stripe',${"acct_"+randomUUID().replaceAll("-","")},${enrolled.account}::uuid)`;
  expect(await service.observe(enrolled.observer,enrolled.capture)).toEqual({kind:"DENIED"});
 },30000);
});
