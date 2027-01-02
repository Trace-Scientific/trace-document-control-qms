import { describe, expect, it } from "vitest";
import { classifyLifecycle, lifecycleInput } from "./commercial-lifecycle";

const now = new Date("2030-01-01T00:00:00Z");
const row: Parameters<typeof classifyLifecycle>[0] = {
  customerAccountId:"customer",accountCode:"test",displayName:"Synthetic",accountStatus:"ACTIVE",organizationLinked:true,
  organizationActive:true,renewalAt:null,currentCount:1,pendingCount:0,pendingDue:0,scheduledCount:0,
  contractId:"contract",contractStatus:"ACTIVE",planName:"Essential",approvedContract:true,
  endsAt:new Date("2030-01-31T00:00:00Z"),startsAt:new Date("2029-01-31T00:00:00Z"),currency:"USD",
  cadence:"MONTHLY",baseCents:10000,baseSeats:10,successorId:null,successorStatus:null,successorReplaceable:false,
  primaryContact:true,occupiedFullSeats:5,sandboxCustomerMaps:0,issuedInvoices:0,sandboxMappedInvoices:0,exportReviewJobs:0,
};
describe("commercial lifecycle follow-up",()=>{
  it("includes the exact horizon and distinguishes already ended terms",()=>{
    expect(classifyLifecycle(row,now,30)).toMatchObject({due:true,ended:false,renewalAction:"Prepare approved renewal"});
    expect(classifyLifecycle({...row,endsAt:new Date("2029-12-31"),currentCount:0,contractStatus:"EXPIRED"},now,30)).toMatchObject({due:true,ended:true,renewalAction:"Prepare approved renewal"});
  });
  it("masks ambiguous contract and successor values rather than presenting a choice",()=>{
    expect(classifyLifecycle({...row,currentCount:2},now,30)).toMatchObject({due:false,contractId:null,baseCents:null,successorId:null,renewalAction:"Overlapping current contracts — review"});
  });
  it("requires manual review of an unsafe cancelled successor and recognizes eligible replacement",()=>{
    expect(classifyLifecycle({...row,successorId:"cancelled",successorStatus:"CANCELLED"},now,30).renewalAction).toBe("Successor history — manual review");
    expect(classifyLifecycle({...row,successorId:"cancelled",successorStatus:"CANCELLED",successorReplaceable:true},now,30).renewalAction).toBe("Prepare approved replacement");
    expect(classifyLifecycle({...row,accountStatus:"SUSPENDED",successorStatus:"CANCELLED",successorReplaceable:true},now,30).renewalAction).toBe("Account or contract on hold");
  });
  it("separates profile reminder, local sandbox job review, and pending start follow-up",()=>{
    const result=classifyLifecycle({...row,endsAt:null,renewalAt:now,pendingCount:1,pendingDue:1,primaryContact:false,exportReviewJobs:2},now,30);
    expect(result).toMatchObject({due:false,reminderDue:true,renewalAction:"Review account renewal reminder"});
    expect(result.flags).toEqual(expect.arrayContaining(["Pending contract start reached","No primary billing contact","Sandbox export follow-up"]));
  });
  it("bounds pagination and rejects unknown query fields",()=>{
    expect(lifecycleInput.parse({})).toMatchObject({horizon:"90",view:"attention",page:1});
    expect(lifecycleInput.safeParse({page:"201"}).success).toBe(false);
    expect(lifecycleInput.safeParse({environment:"PRODUCTION"}).success).toBe(false);
  });
});
