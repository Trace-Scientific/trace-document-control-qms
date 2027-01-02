import { describe,expect,it } from "vitest";
import { authorizeBillingWorklist,billingFollowUpHistoryInput,billingFollowUpInput,billingWorklistCsv,billingWorklistInput,type BillingWorklistItem } from "./billing-support-worklist";
import type { PlatformAuthorizationContext } from "./authorization";
import { financialCsv } from "../billing/financial-download";

const context:PlatformAuthorizationContext={platformIdentityId:"actor",platformMembershipId:"membership",identityStatus:"ACTIVE",
  membershipStatus:"ACTIVE",grants:["platform.support.request","platform.subscription.read"]};
const row:BillingWorklistItem={id:"synthetic-id",organizationName:"=unsafe organization",submittedByName:"private requester",
  subject:"private subject",description:"private description",category:"BILLING",priority:"HIGH",status:"ACKNOWLEDGED",
  applicationVersion:"version",pageContext:"billing",browserFamily:"browser",correlationId:"private correlation",
  submittedAt:"2030-01-02T08:00:00-08:00",acknowledgedAt:"2030-01-02T19:00:00Z",closedAt:null,
  assignedToIdentityId:"internal id",assigneeName:"Owner",assignedAt:"2030-01-02T17:00:00Z",assignmentRevision:1,
  responseDueAt:"2030-01-02T18:00:00Z",closureDueAt:null,responseSlaState:"LATE",closureSlaState:"NONE",
  customerResolution:"private response",billingInvoiceNumber:"INV-1",billingTransaction:{kind:"receipt",id:"transaction-id"},linkedSupportCaseId:null,linkedSupportCaseNumber:null,
  ownerEligible:true,canFollowUp:true,followUpSequence:1,followUpOutcome:"WAITING_INTERNAL",
  nextFollowUpAt:"2030-01-03T00:00:00Z",followUpDue:false};
describe("billing support worklist",()=>{
  it("requires both active billing and support authorization",()=>{
    expect(()=>authorizeBillingWorklist(context)).not.toThrow();
    for(const denied of [{...context,grants:["platform.support.request"] as const},{...context,grants:["platform.subscription.read"] as const},
      {...context,identityStatus:"INACTIVE" as const},{...context,membershipStatus:"INACTIVE" as const}])
      expect(()=>authorizeBillingWorklist(denied)).toThrow();
  });
  it("strictly bounds view and page queries",()=>{
    expect(billingWorklistInput.parse({})).toEqual({status:"ACTIVE",focus:"ALL",page:1});
    expect(billingWorklistInput.safeParse({focus:"OTHER"}).success).toBe(false);
    expect(billingWorklistInput.safeParse({page:"0"}).success).toBe(false);
    expect(billingWorklistInput.safeParse({page:"10000"}).success).toBe(false);
    expect(billingWorklistInput.safeParse({customerId:"unscoped"}).success).toBe(false);
    expect(billingWorklistInput.safeParse({invoiceId:"bad-invoice"}).success).toBe(false);
    const invoiceId="3cb194a0-6ede-4ca8-b517-d0bd1a91630d";
    expect(billingWorklistInput.parse({invoiceId})).toEqual({status:"ACTIVE",focus:"ALL",page:1,invoiceId});
    expect(billingFollowUpHistoryInput.parse({requestId:invoiceId,before:invoiceId})).toEqual({requestId:invoiceId,before:invoiceId});
    for(const input of [{requestId:invoiceId,before:"bad"},{requestId:invoiceId,before:invoiceId,page:1},{before:invoiceId}])
      expect(billingFollowUpHistoryInput.safeParse(input).success).toBe(false);
  });
  it("requires an explicit revision, sequence, idempotency key, outcome and next follow-up",()=>{
    const input={requestId:"56777836-bdd7-41a4-b1ad-0ebfef7ed3df",assignmentRevision:0,expectedSequence:0,
      submissionKey:"56777836-bdd7-41a4-b1ad-0ebfef7ed3de",outcome:"WAITING_CUSTOMER",nextFollowUpAt:"2030-01-01T00:00:00Z",reason:" Review "};
    expect(billingFollowUpInput.parse(input).reason).toBe("Review");
    for(const invalid of [{...input,assignmentRevision:-1},{...input,expectedSequence:0.5},{...input,submissionKey:"bad"},
      {...input,outcome:"CLOSE"},{...input,nextFollowUpAt:"2030-01-01"},{...input,reason:" "},{...input,sendNotification:true}])
      expect(billingFollowUpInput.safeParse(invalid).success).toBe(false);
  });
  it("exports only minimized operational metadata, normalizes UTC and protects spreadsheet formulas",()=>{
    const csv=financialCsv(billingWorklistCsv({asOf:"2030-01-02T20:00:00Z",items:[row],total:1,page:1,pageSize:50},
      billingWorklistInput.parse({format:"csv",focus:"MINE"})));
    expect(csv).toContain("2030-01-02T16:00:00.000Z");
    expect(csv).toContain("'=unsafe organization");
    expect(csv).toContain("Transaction kind");expect(csv).toContain("transaction-id");expect(csv).toContain("INV-1");expect(csv).toContain("LATE");expect(csv).toContain("WAITING_INTERNAL");
    for(const prohibited of ["private requester","private subject","private description","private correlation","private response","internal id"])
      expect(csv).not.toContain(prohibited);
  });
});
