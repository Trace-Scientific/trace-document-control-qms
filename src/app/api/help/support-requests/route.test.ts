import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "./route";
import { ClientBillingAccessDenied } from "@/lib/billing/client-authorization";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { HelpSupportInvoiceUnavailable, HelpSupportSubmissionConflict } from "@/lib/platform/help-support-request";

const mocks=vi.hoisted(()=>({authenticate:vi.fn(),scope:vi.fn(),create:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",async original=>({...await original<typeof import("@/lib/security/authenticated-request")>(),authenticateRequest:mocks.authenticate}));
vi.mock("@/lib/billing/client-authorization",async original=>({...await original<typeof import("@/lib/billing/client-authorization")>(),withClientBillingScope:mocks.scope}));
vi.mock("@/lib/platform/help-support-request",async original=>({...await original<typeof import("@/lib/platform/help-support-request")>(),createHelpSupportRequest:mocks.create}));

const origin="https://qms.example.test",invoiceId="12345678-1234-4234-8234-123456789abc",id="b11d8713-5f75-4d98-a510-01b0d0547974";
const actor={organizationId:"org",userId:"user"},scope={...actor,customerAccountId:"account"},tx={};
const input={subject:"Question about receipt",description:"Synthetic question about a payment.",category:"BILLING",priority:"NORMAL",
  billingInvoiceId:invoiceId,billingTransaction:{kind:"receipt",id},submissionKey:"3cb194a0-6ede-4ca8-b517-d0bd1a91630d"};
function post(body:object=input,requestOrigin=origin){
  return POST(new NextRequest(origin+"/api/help/support-requests",{method:"POST",headers:{"content-type":"application/json",origin:requestOrigin},body:JSON.stringify(body)}));
}
beforeEach(()=>{
  vi.resetAllMocks();vi.stubEnv("QMS_PUBLIC_ORIGIN",origin);
  mocks.authenticate.mockResolvedValue(actor);
  mocks.scope.mockImplementation(async(_request,_permission,read)=>read(tx,scope));
  mocks.create.mockResolvedValue({id,status:"OPEN",submittedAt:new Date("2026-12-31"),replayed:false});
});
afterEach(()=>vi.unstubAllEnvs());
it("submits the exact transaction in the authenticated account and keeps the existing lifecycle",async()=>{
  expect((await post()).status).toBe(201);
  expect(mocks.scope.mock.calls[0][1]).toBe("billing.read");
  const {billingInvoiceId,billingTransaction,...details}=input;
  expect(mocks.create).toHaveBeenCalledWith(scope,details,{id:billingInvoiceId,customerAccountId:"account",tx,transaction:billingTransaction});
  mocks.create.mockResolvedValueOnce({id,status:"OPEN",submittedAt:new Date("2026-12-31"),replayed:true});
  expect((await post()).status).toBe(200);
});
it("rejects malformed, unbound or wrong-category transaction input without reading or creating a case",async()=>{
  for(const invalid of [{...input,billingInvoiceId:undefined},{...input,category:"GENERAL"},{...input,billingTransaction:{kind:"invoice",id}},
    {...input,billingTransaction:{kind:"receipt",id:"invalid"}},{...input,billingTransaction:{kind:"credit",id,customerAccountId:"other"}}])
    expect((await post(invalid)).status).toBe(400);
  expect(mocks.scope).not.toHaveBeenCalled();expect(mocks.create).not.toHaveBeenCalled();
});
it("requires authentication and same-origin intent",async()=>{
  expect((await post(input,"https://foreign.example.test")).status).toBe(403);
  mocks.authenticate.mockRejectedValueOnce(new AuthenticationRequiredError());
  expect((await post()).status).toBe(401);expect(mocks.create).not.toHaveBeenCalled();
});
it("returns the same unavailable result for wrong-tenant, missing and wrong-invoice transaction references",async()=>{
  mocks.scope.mockRejectedValueOnce(new ClientBillingAccessDenied());
  const denied=await post();
  expect(denied.status).toBe(404);
  mocks.create.mockRejectedValueOnce(new HelpSupportInvoiceUnavailable());
  const unavailable=await post();
  expect(unavailable.status).toBe(404);expect(await denied.json()).toEqual(await unavailable.json());
  mocks.create.mockRejectedValueOnce(new HelpSupportSubmissionConflict());
  expect((await post()).status).toBe(409);
});
it("keeps invoice-only and general support submissions compatible",async()=>{
  expect((await post({...input,billingTransaction:undefined})).status).toBe(201);
  expect(mocks.create.mock.calls[0][2]).toMatchObject({id:invoiceId,transaction:undefined});
  expect((await post({...input,billingTransaction:undefined,billingInvoiceId:undefined,category:"GENERAL"})).status).toBe(201);
  expect(mocks.create.mock.calls[1][0]).toEqual(actor);expect(mocks.create.mock.calls[1]).toHaveLength(2);
});
