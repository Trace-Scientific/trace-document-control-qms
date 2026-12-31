import { describe,expect,it } from "vitest";
import type { AuthorizationContext, ScopeType } from "@/lib/security/authorization";
import { allowedSupervisorSources,canFilterSupervisorPersonnel,supervisorWorkLink } from "./supervisor-work";
import { myWorkSources, type MyWorkItem } from "./my-work";

const keys=["training.read","training.manage","document.read","document.review.manage","document.distribute","quality_event.read","quality_event.manage","management_review.read","management_review.manage","personnel.read","qa.read","qa.manage","audit.read","audit.manage","lab_test.read","lab_test.manage","equipment.read","equipment.manage","procurement.read","procurement.manage","inventory.read","inventory.manage","accreditation.read","requirement_evidence.read","requirement_evidence.manage"];
const context=(permissions=keys,scopeType:ScopeType="ORGANIZATION",scopeId:string|null=null):AuthorizationContext=>({
  userId:"supervisor",organizationId:"lab",userState:"ACTIVE",
  grants:permissions.map(permission=>({permission,scopeType,scopeId})),
});
describe("supervisor source oversight authority",()=>{
  it("authorizes only paired organization read and management grants",()=>{
    expect(allowedSupervisorSources(context())).toEqual([...myWorkSources]);
    expect(allowedSupervisorSources(context(["quality_event.read"]))).toEqual([]);
    expect(allowedSupervisorSources(context(["quality_event.manage"]))).toEqual([]);
    expect(allowedSupervisorSources(context(["quality_event.manage","quality_event.read","training.read"]))).toEqual(["CAPA","RISK_REVIEW"]);
    expect(allowedSupervisorSources(context(["audit.read"]))).toEqual([]);
    expect(allowedSupervisorSources(context(["audit.manage"]))).toEqual([]);
    expect(allowedSupervisorSources(context(["audit.read","audit.manage"]))).toEqual(["INTERNAL_AUDIT","AUDIT_FINDING"]);
    expect(allowedSupervisorSources(context(["lab_test.read"]))).toEqual([]);
    expect(allowedSupervisorSources(context(["lab_test.manage"]))).toEqual([]);
    expect(allowedSupervisorSources(context(["lab_test.read","lab_test.manage"]))).toEqual(["PT_EVENT","VALIDATION_PROJECT"]);
    expect(allowedSupervisorSources(context(["equipment.read"]))).toEqual([]);
    expect(allowedSupervisorSources(context(["equipment.manage"]))).toEqual([]);
    expect(allowedSupervisorSources(context(["equipment.read","equipment.manage"]))).toEqual(["EQUIPMENT"]);
    expect(allowedSupervisorSources(context(["inventory.read"]))).toEqual([]);
    expect(allowedSupervisorSources(context(["inventory.manage"]))).toEqual([]);
    expect(allowedSupervisorSources(context(["accreditation.read","requirement_evidence.read"]))).toEqual([]);
    expect(allowedSupervisorSources(context(["accreditation.read","requirement_evidence.manage"]))).toEqual([]);
    expect(allowedSupervisorSources(context(["accreditation.read","requirement_evidence.read","requirement_evidence.manage"]))).toEqual(["ACCREDITATION_REQUIREMENT"]);
    expect(allowedSupervisorSources(context(["inventory.read","inventory.manage"]))).toEqual(["INVENTORY_LOT"]);
    expect(allowedSupervisorSources(context(["procurement.read"]))).toEqual([]);
    expect(allowedSupervisorSources(context(["procurement.manage"]))).toEqual([]);
    expect(allowedSupervisorSources(context(["procurement.read","procurement.manage"]))).toEqual(["SUPPLIER_QUALIFICATION"]);
    expect(allowedSupervisorSources(context(["qa.read"]))).toEqual([]);
    expect(allowedSupervisorSources(context(["qa.manage"]))).toEqual([]);
    expect(allowedSupervisorSources(context(["qa.read","qa.manage"]))).toEqual(["QA_OBJECTIVE","QA_MEASUREMENT"]);
    expect(allowedSupervisorSources(context(["document.read","document.distribute"]))).toEqual(["ACKNOWLEDGMENT"]);
    expect(allowedSupervisorSources(context(["document.read","document.review.manage"]))).toEqual(["PERIODIC_REVIEW"]);
  });
  it.each(["SITE","DEPARTMENT"] as const)("fails closed for %s-only source grants, even if the owner has a job assignment there",scope=>{
    expect(allowedSupervisorSources(context(keys,scope,"assigned-scope"))).toEqual([]);
    expect(canFilterSupervisorPersonnel(context(keys,scope,"assigned-scope"))).toBe(false);
  });
  it("rejects malformed organization scope and all inactive accounts",()=>{
    expect(allowedSupervisorSources(context(keys,"ORGANIZATION","not-null"))).toEqual([]);
    for(const userState of ["SUSPENDED","INVITED","DEACTIVATED"] as const){
      expect(allowedSupervisorSources({...context(),userState})).toEqual([]);
      expect(canFilterSupervisorPersonnel({...context(),userState})).toBe(false);
    }
  });
  it("requires independent personnel access",()=>{
    expect(canFilterSupervisorPersonnel(context(["training.manage","training.read"]))).toBe(false);
    expect(canFilterSupervisorPersonnel(context())).toBe(true);
  });
  it("never routes an overseer to a personal learner or signature workflow",()=>{
    const item:MyWorkItem={source:"TRAINING",id:"assignment",parentId:"parent",reference:"ref",title:"title",stage:"stage",dueOn:null,priority:"UPCOMING"};
    expect(supervisorWorkLink(item).href).toContain("supervisorTraining=assignment");
    expect(supervisorWorkLink({...item,source:"PERIODIC_REVIEW"}).href).toContain("supervisorPeriodicReview=assignment");
    expect(supervisorWorkLink({...item,source:"ACKNOWLEDGMENT"}).href).toContain("supervisorAcknowledgment=assignment");
    expect(supervisorWorkLink({...item,source:"CAPA"}).href).toContain("qualityEvent=parent&capaAction=assignment");
    expect(supervisorWorkLink({...item,source:"QA_OBJECTIVE"})).toMatchObject({href:"/qa?planId=parent&section=objectives&objectiveId=assignment",label:"Open objective review"});
    expect(supervisorWorkLink({...item,source:"QA_MEASUREMENT",dueOn:"2024-02-29"}).href).toContain("windowEnd=2024-02-29");
    expect(supervisorWorkLink({...item,source:"RISK_REVIEW"}).href).toContain("riskRecord=assignment");
    expect(supervisorWorkLink({...item,source:"ACCREDITATION_REQUIREMENT"})).toEqual({href:"/?accreditationProgram=parent&accreditationRequirement=assignment#operational-workspaces",label:"Open accreditation requirement"});
    expect(supervisorWorkLink({...item,source:"INVENTORY_LOT"})).toEqual({href:"/?inspectionTarget=inventory&inventoryLot=assignment&inventoryLotWork=1#operational-workspaces",label:"Open lot review"});
    expect(supervisorWorkLink({...item,source:"SUPPLIER_QUALIFICATION"})).toEqual({href:"/?inspectionTarget=suppliers&supplierRecord=assignment#operational-workspaces",label:"Open supplier qualification"});
    expect(supervisorWorkLink({...item,source:"EQUIPMENT"})).toMatchObject({href:"/?inspectionTarget=equipment&equipmentRecord=assignment#operational-workspaces",label:"Open equipment record"});
    expect(supervisorWorkLink({...item,source:"VALIDATION_PROJECT"})).toMatchObject({href:"/?validationProject=assignment#operational-workspaces",label:"Open validation project"});
    expect(supervisorWorkLink({...item,source:"MANAGEMENT_REVIEW"}).href).toContain("managementReview=parent&managementReviewAction=assignment");
  });
});
