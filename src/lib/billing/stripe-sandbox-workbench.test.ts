import { NextRequest } from "next/server";
import { beforeEach,afterEach,expect,it,vi } from "vitest";
import { workbenchPolicy,getSandboxWorkbenchAccess,mutateSandboxWorkbench,readSandboxWorkbench } from "./stripe-sandbox-workbench";
const { scope,access,issue,page,reviewers,store,acceptance }=vi.hoisted(()=>({scope:vi.fn(),access:vi.fn(),issue:vi.fn(),page:vi.fn(),reviewers:vi.fn(),store:vi.fn(),acceptance:vi.fn()}));
vi.mock("./client-authorization",()=>({ClientBillingAccessDenied:class extends Error{},withRequiredClientBillingGrants:scope}));
vi.mock("../db",()=>({db:{}}));
vi.mock("./stripe-sandbox-financial-review-postgres",()=>({createPostgresStripeFinancialReviewStore:store}));
vi.mock("./stripe-sandbox-acceptance-postgres",()=>({createPostgresStripeSandboxAcceptanceStore:acceptance}));
const policy={mode:"SANDBOX",provider:"stripe",providerAccountId:"acct_synthetic",checkoutOrigins:["https://checkout.stripe.com"],currencies:["USD"],maxAmountCents:50000,maxSessionSeconds:3600,maxWebhookAgeSeconds:300};
const actor={customerAccountId:"b11d8713-5f75-4d98-a510-01b0d0547974",userId:"b11d8713-5f75-4d98-a510-01b0d0547975",organizationId:"b11d8713-5f75-4d98-a510-01b0d0547976"};
const req=new NextRequest("http://localhost/billing/sandbox");
beforeEach(()=>{
  vi.resetAllMocks();vi.stubEnv("QMS_STRIPE_SANDBOX_WORKBENCH_POLICY",JSON.stringify(policy));
  scope.mockImplementation(async (_req,_grants,run)=>run({},actor));
  store.mockReturnValue({workbenchAccess:access,workbenchPage:page,workbenchReviewers:reviewers});acceptance.mockReturnValue({issue});
});
afterEach(()=>vi.unstubAllEnvs());
it("denies missing and malformed policy before reading account or sandbox data",async()=>{
  vi.stubEnv("QMS_STRIPE_SANDBOX_WORKBENCH_POLICY",undefined);
  await expect(getSandboxWorkbenchAccess(req)).rejects.toThrow();expect(scope).not.toHaveBeenCalled();
  expect(workbenchPolicy("not JSON")).toBeNull();
  expect(workbenchPolicy(JSON.stringify({...policy,mode:"LIVE"}))).toBeNull();
  expect(workbenchPolicy(JSON.stringify({...policy,checkoutOrigins:["https://example.invalid"]}))).toBeNull();
  expect(workbenchPolicy(JSON.stringify({...policy,secret:"synthetic"}))).toBeNull();
});
it("uses server-resolved actor/account and policy and requires both billing grants",async()=>{
  page.mockResolvedValue({rows:[]});
  expect(await readSandboxWorkbench(req,{view:"list",offset:0})).toEqual({rows:[]});
  expect(scope).toHaveBeenCalledWith(req,["billing.read","billing.payment.manage"],expect.any(Function));
  expect(store).toHaveBeenCalledWith({},policy,{customerAccountId:actor.customerAccountId,userId:actor.userId});
  expect(page).toHaveBeenCalledWith(0);
  expect(await readSandboxWorkbench(req,{view:"operations",offset:10,invoiceId:actor.organizationId})).toEqual({rows:[]});
  expect(page).toHaveBeenCalledWith(10,actor.organizationId,true);
});
it("strips the issued authorization manifest from mutation results",async()=>{
  const requestId=actor.organizationId,collectorId=actor.userId,issuanceId=actor.customerAccountId;
  issue.mockResolvedValue({kind:"ISSUED",authorization:{providerAccountId:"acct_synthetic",approvalId:issuanceId}});
  expect(await mutateSandboxWorkbench(req,{action:"issue",requestId,collectorId,issuanceId,minutes:5,attestation:"SYNTHETIC_READ_ONLY_ACCEPTANCE"})).toBe("ISSUED");
  expect(issue).toHaveBeenCalledWith(requestId,collectorId,"SYNTHETIC_READ_ONLY_ACCEPTANCE",5,issuanceId);
});

it("dispatches the reviewer directory using server-resolved scope and the requested action role",async()=>{
  const data={rows:[{id:actor.userId,name:"Synthetic reviewer"}],offset:50,hasMore:false};
  reviewers.mockResolvedValue(data);
  expect(await readSandboxWorkbench(req,{view:"reviewers",requestId:actor.organizationId,role:"assignee",search:"reviewer",offset:50})).toEqual(data);
  expect(scope).toHaveBeenCalledWith(req,["billing.read","billing.payment.manage"],expect.any(Function));
  expect(store).toHaveBeenCalledWith({},policy,{customerAccountId:actor.customerAccountId,userId:actor.userId});
  expect(reviewers).toHaveBeenCalledWith(actor.organizationId,"assignee","reviewer",50);
});
