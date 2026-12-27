import type {PrismaClient} from "@prisma/client";
import {randomUUID} from "node:crypto";
import {beforeEach,expect,it,vi} from "vitest";
import {acceptanceDatabase,acceptanceRole,acceptanceAttestation,acceptanceCommand,localAcceptanceDatabaseUrl,runStripeSandboxAcceptance} from "./stripe-sandbox-acceptance-console";
import {stripeSandboxFixture} from "./testing/stripe-sandbox-provider.fixture";
const {app,checkout,intake}=vi.hoisted(()=>({app:vi.fn(),checkout:vi.fn(),intake:vi.fn()}));
vi.mock("./stripe-sandbox-application",()=>({createStripeSandboxApplication:app}));
const f=stripeSandboxFixture(),scope={customerAccountId:randomUUID(),userId:randomUUID()};
const command={action:"checkout",attestation:acceptanceAttestation,...scope,invoiceId:randomUUID(),idempotencyKey:randomUUID(),revealCheckoutUrl:true};
const fetcher=vi.fn(),dependencies={clock:f.clock,fetch:fetcher,keys:new Uint8Array(32),privateTerminal:false};
const dbRow={database:acceptanceDatabase,role:acceptanceRole,schema:"public"};
const invoice={remainingCents:1200n,payments:0n,credits:0n,reservations:1n,sessions:1n};
function database(...results:unknown[][]){
  const raw=vi.fn();for(const rows of results)raw.mockResolvedValueOnce(rows);
  return {db:{$queryRaw:raw} as unknown as PrismaClient,raw};
}
beforeEach(()=>{vi.resetAllMocks();app.mockReturnValue({forScope:()=>({checkout}),intake});});
it("allows only explicit local dedicated URLs without query, ambiguous host, alternate role or database",()=>{
  const url="postgresql://"+acceptanceRole+":synthetic@127.0.0.1:5433/"+acceptanceDatabase;
  expect(localAcceptanceDatabaseUrl(url)).toBe(url);
  for(const invalid of [undefined,url.replace("127.0.0.1","remote.invalid"),url.replace("127.0.0.1","localhost"),url.replace(acceptanceRole,"postgres"),url.replace(acceptanceDatabase,"qms"),url+"?schema=public",url+"#fragment",url.replace(":5433",""),"postgresql://"+acceptanceRole+":synthetic@127.0.0.1.evil.invalid:5433/"+acceptanceDatabase])expect(localAcceptanceDatabaseUrl(invalid)).toBeNull();
});
it("rejects live, non-attested, user-supplied money, unknown actions and non-synthetic scope before provider composition",async()=>{
  const {db,raw}=database([dbRow],[]);
  for(const input of [{...command,attestation:"LIVE"},{...command,amountCents:100},{...command,action:"charge"}])expect(await runStripeSandboxAcceptance(db,f.configuration,f.credentials,input,dependencies)).toEqual({kind:"DENIED"});
  expect(raw).not.toHaveBeenCalled();
  expect(await runStripeSandboxAcceptance(db,{...f.configuration,mode:"LIVE"},f.credentials,command,dependencies)).toEqual({kind:"DENIED"});
  expect(await runStripeSandboxAcceptance(db,f.configuration,f.credentials,command,dependencies)).toEqual({kind:"DENIED_OR_UNAVAILABLE"});
  expect(app).not.toHaveBeenCalled();expect(fetcher).not.toHaveBeenCalled();
});
it("checks connected database identity and still refuses a changed or missing invoice",async()=>{
  const wrong=database([{...dbRow,database:"production"}]);
  expect(await runStripeSandboxAcceptance(wrong.db,f.configuration,f.credentials,command,dependencies)).toEqual({kind:"DENIED_OR_UNAVAILABLE"});
  const changed=database([dbRow],[{id:scope.userId}],[{...invoice,payments:1n,remainingCents:1000n}]);
  expect(await runStripeSandboxAcceptance(changed.db,f.configuration,f.credentials,command,dependencies)).toEqual({kind:"HELD"});
  expect(app).not.toHaveBeenCalled();
});
it("dispatches the exact scoped checkout and only reveals its URL for explicitly private terminal output",async()=>{
  const response={kind:"READY",requestId:randomUUID(),checkoutUrl:"https://checkout.stripe.com/c/pay/cs_test_A",expiresAt:new Date().toISOString(),replayed:false};
  checkout.mockResolvedValue(response);
  const createDb=()=>database([dbRow],[{id:scope.userId}],[invoice]).db;
  expect(await runStripeSandboxAcceptance(createDb(),f.configuration,f.credentials,command,dependencies)).toMatchObject({kind:"READY",checkoutUrlWithheld:true});
  expect(await runStripeSandboxAcceptance(createDb(),f.configuration,f.credentials,{...command,revealCheckoutUrl:false},{...dependencies,privateTerminal:true})).not.toHaveProperty("checkoutUrl");
  expect(await runStripeSandboxAcceptance(createDb(),f.configuration,f.credentials,command,{...dependencies,privateTerminal:true})).toMatchObject({checkoutUrl:response.checkoutUrl});
  expect(checkout).toHaveBeenCalledWith({invoiceId:command.invoiceId,idempotencyKey:command.idempotencyKey});
});
it("inspects unchanged commercial balances offline and does not create a provider adapter",async()=>{
  const {db}=database([dbRow],[{id:scope.userId}],[invoice]);
  expect(await runStripeSandboxAcceptance(db,f.configuration,null,{action:"inspect",attestation:acceptanceAttestation,...scope,invoiceId:command.invoiceId},dependencies)).toMatchObject({kind:"INSPECTED",remainingCents:"1200",payments:"0",credits:"0",commercialLedgerUnchanged:true});
  expect(app).not.toHaveBeenCalled();
});
it("requires canonical raw signed bytes; rejects malformed input, returns only event disposition",async()=>{
  const base={action:"webhook",attestation:acceptanceAttestation,signature:"synthetic-signature"};
  expect(acceptanceCommand.safeParse({...base,rawBodyBase64:"a".repeat(400000)}).success).toBe(false);
  expect(await runStripeSandboxAcceptance(database([dbRow]).db,f.configuration,f.credentials,{...base,rawBodyBase64:"!!!!"},dependencies)).toEqual({kind:"INVALID"});
  expect(intake).not.toHaveBeenCalled();
  intake.mockResolvedValue({kind:"RECORDED",rail:"CHECKOUT",decision:"DUPLICATE",privatePayload:"not returned"});
  expect(await runStripeSandboxAcceptance(database([dbRow]).db,f.configuration,f.credentials,{...base,rawBodyBase64:Buffer.from("synthetic").toString("base64")},dependencies)).toEqual({kind:"RECORDED",rail:"CHECKOUT",decision:"DUPLICATE"});
  expect(fetcher).not.toHaveBeenCalled();
});
