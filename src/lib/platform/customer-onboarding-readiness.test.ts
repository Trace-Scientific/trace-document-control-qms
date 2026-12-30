import { describe,expect,it } from "vitest";
import type { CustomerOnboardingProgress } from "./customer-accounts";
import { buildOnboardingQueue,nextOnboardingStep,overContractedCapacity, type OnboardingQueueRow } from "./customer-onboarding-readiness";

const ready:CustomerOnboardingProgress={
  customerStatus:"ACTIVE",laboratoryActive:true,contractDateRecorded:true,
  administratorEnrollment:null,activationAdministratorReady:null,laboratorySignInRecorded:true,
  activeSites:1,activeDepartments:2,subscription:"ACTIVE",
  fullUserCapacity:{occupied:2,allowance:5},limitedUserCapacity:{occupied:0,allowance:null},
  siteCapacity:{occupied:1,allowance:2},billingContactsRecorded:true,
};
describe("onboarding readiness",()=>{
  it("walks prospect, provisioning, actual enrollment and activation in order",()=>{
    expect(nextOnboardingStep({...ready,customerStatus:"PROSPECT",contractDateRecorded:false})).toBe("CONTRACT");
    expect(nextOnboardingStep({...ready,customerStatus:"PROSPECT"})).toBe("START_ONBOARDING");
    expect(nextOnboardingStep({...ready,customerStatus:"ONBOARDING",laboratoryActive:null})).toBe("LABORATORY");
    expect(nextOnboardingStep({...ready,customerStatus:"ONBOARDING",laboratoryActive:false,administratorEnrollment:"COMPLETED",activationAdministratorReady:false})).toBe("ENROLLMENT");
    expect(nextOnboardingStep({...ready,customerStatus:"ONBOARDING",laboratoryActive:false,activationAdministratorReady:true})).toBe("ACTIVATION");
  });
  it("does not require historical invitation evidence for a linked active laboratory",()=>{
    expect(nextOnboardingStep(ready)).toBe("SETUP_COMPLETE");
    expect(nextOnboardingStep({...ready,customerStatus:"ONBOARDING"})).toBe("ACTIVATION");
    expect(nextOnboardingStep({...ready,customerStatus:"ONBOARDING",subscription:null})).toBe("BILLING_RESTRICTED");
    expect(nextOnboardingStep({...ready,customerStatus:"SUSPENDED"})).toBe("INACTIVE_ACCOUNT");
  });
  it.each(["NONE","PENDING","CONFLICT","SUSPENDED"] as const)("routes %s subscriptions to review",subscription=>{
    expect(nextOnboardingStep({...ready,subscription,contractDateRecorded:false})).toBe("SUBSCRIPTION");
  });
  it("identifies full, limited, and site overages and missing allowances without equating null and zero",()=>{
    expect(overContractedCapacity(ready)).toBe(false);
    for(const change of [
      {fullUserCapacity:{occupied:3,allowance:2}}, {limitedUserCapacity:{occupied:1,allowance:0}},
      {siteCapacity:{occupied:2,allowance:1}}, {siteCapacity:{occupied:0,allowance:null}},
      {siteCapacity:{occupied:0,allowance:0},activeSites:0}, {fullUserCapacity:{occupied:1,allowance:null}},
    ])expect(nextOnboardingStep({...ready,...change})).toBe("CAPACITY");
    expect(nextOnboardingStep({...ready,fullUserCapacity:{occupied:2,allowance:2}})).toBe("SETUP_COMPLETE");
  });
  it("distinguishes pending sign-in, contacts, and site/department setup from completion",()=>{
    expect(nextOnboardingStep({...ready,laboratorySignInRecorded:false})).toBe("FIRST_SIGN_IN");
    expect(nextOnboardingStep({...ready,billingContactsRecorded:false})).toBe("BILLING_CONTACTS");
    expect(nextOnboardingStep({...ready,activeDepartments:0})).toBe("LAB_SETUP");
    expect(nextOnboardingStep({...ready,activeSites:0,siteCapacity:{occupied:0,allowance:2}})).toBe("LAB_SETUP");
  });
  it("does not infer financial readiness from a restricted view",()=>{
    const restricted={...ready,subscription:null,fullUserCapacity:null,limitedUserCapacity:null,siteCapacity:null,billingContactsRecorded:null};
    expect(nextOnboardingStep(restricted)).toBe("BILLING_RESTRICTED");
    expect(nextOnboardingStep({...restricted,activeSites:0})).toBe("LAB_SETUP");
  });
  it("filters the whole bounded result before paging, preserving summary counts and stable ordering",()=>{
    const row=(id:number,progress=ready):Omit<OnboardingQueueRow,"step">=>({
      id:String(id).padStart(3,"0"),displayName:"Synthetic lab",accountCode:String(id),lockVersion:0,progress,
    });
    const rows=[row(99),...Array.from({length:30},(_,i)=>row(i,{...ready,contractDateRecorded:false}))];
    const report=buildOnboardingQueue(rows,{status:"ALL",search:"",step:"ATTENTION",page:2},"2026-12-28T00:00:00Z");
    expect(report).toMatchObject({matched:31,total:30,page:2,pageSize:25,counts:{CONTRACT:30,SETUP_COMPLETE:1}});
    expect(report.rows.map(r=>r.id)).toEqual(["025","026","027","028","029"]);
    expect(buildOnboardingQueue(rows,{status:"ALL",search:"",step:"SETUP_COMPLETE",page:1},"2026-12-28").rows.map(r=>r.id)).toEqual(["099"]);
  });
});
