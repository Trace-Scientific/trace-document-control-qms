import { describe,expect,it } from "vitest";
import { allowedMyWorkSources,myWorkLink,myWorkSources,recoverWorkPage,workPageCount,type MyWorkItem } from "./my-work";
import type { AuthorizationContext } from "@/lib/security/authorization";

const context:AuthorizationContext={userId:"user",organizationId:"org",userState:"ACTIVE",grants:[]};
describe("personal work center",()=>{
  it("allows an employee with no manager permissions to see training only",()=>{
    expect(allowedMyWorkSources(context,true)).toEqual(["TRAINING"]);
    expect(allowedMyWorkSources(context,false)).toEqual([]);
    expect(allowedMyWorkSources({...context,userState:"SUSPENDED"},true)).toEqual([]);
  });
  it("requires organization scope just like source queues; scoped or manage-only grants do not imply access",()=>{
    const grants=[
      {permission:"document.review.complete",scopeType:"SITE" as const,scopeId:"site"},
      {permission:"document.acknowledge",scopeType:"ORGANIZATION" as const,scopeId:null},
      {permission:"quality_event.manage",scopeType:"ORGANIZATION" as const,scopeId:null},
      {permission:"management_review.read",scopeType:"ORGANIZATION" as const,scopeId:null},
    ];
    expect(allowedMyWorkSources({...context,grants},false)).toEqual(["ACKNOWLEDGMENT","MANAGEMENT_REVIEW"]);
    expect(allowedMyWorkSources({...context,grants:["document.review.complete","document.acknowledge","quality_event.read","management_review.read","qa.read","audit.read","lab_test.read","equipment.read","procurement.read","inventory.read","accreditation.read","requirement_evidence.read"].map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))},true)).toEqual([...myWorkSources]);
  });
  it("routes to the existing exact source workflows and uses the acknowledgment dialog",()=>{
    const item:MyWorkItem={source:"TRAINING",id:"task",parentId:"parent",reference:"ref",title:"title",stage:"Open",dueOn:null,priority:"UPCOMING"};
    expect(myWorkLink(item)).toBe("/my-training?assignment=task");
    expect(myWorkLink({...item,source:"PERIODIC_REVIEW"})).toBe("/?periodicReviewTask=task");
    expect(myWorkLink({...item,source:"ACKNOWLEDGMENT"})).toBeNull();
    expect(myWorkLink({...item,source:"CAPA"})).toBe("/?qualityEvent=parent&capaAction=task#operational-workspaces");
    expect(myWorkLink({...item,source:"QA_OBJECTIVE"})).toBe("/qa?planId=parent&section=objectives&objectiveId=task");
    expect(myWorkLink({...item,source:"QA_MEASUREMENT",dueOn:"2024-02-29"})).toBe("/qa?planId=parent&section=indicators&indicatorId=task&windowEnd=2024-02-29");
    expect(myWorkLink({...item,source:"INTERNAL_AUDIT"})).toBe("/?audit=task#operational-workspaces");
    expect(myWorkLink({...item,source:"AUDIT_FINDING"})).toBe("/?audit=parent&auditFinding=task#operational-workspaces");
    expect(myWorkLink({...item,source:"ACCREDITATION_REQUIREMENT"})).toBe("/?accreditationProgram=parent&accreditationRequirement=task#operational-workspaces");
    for(const permission of ["accreditation.read","requirement_evidence.read","requirement_evidence.manage"])
      expect(allowedMyWorkSources({...context,grants:[{permission,scopeType:"ORGANIZATION",scopeId:null}]},false)).toEqual([]);
    expect(myWorkLink({...item,source:"INVENTORY_LOT"})).toBe("/?inspectionTarget=inventory&inventoryLot=task&inventoryLotWork=1#operational-workspaces");
    expect(allowedMyWorkSources({...context,grants:[{permission:"inventory.manage",scopeType:"ORGANIZATION",scopeId:null}]},false)).toEqual([]);
    expect(myWorkLink({...item,source:"SUPPLIER_QUALIFICATION"})).toBe("/?inspectionTarget=suppliers&supplierRecord=task#operational-workspaces");
    expect(allowedMyWorkSources({...context,grants:[{permission:"procurement.manage",scopeType:"ORGANIZATION",scopeId:null}]},false)).toEqual([]);
    expect(myWorkLink({...item,source:"EQUIPMENT"})).toBe("/?inspectionTarget=equipment&equipmentRecord=task#operational-workspaces");
    expect(myWorkLink({...item,source:"VALIDATION_PROJECT"})).toBe("/?validationProject=task#operational-workspaces");
    expect(myWorkLink({...item,source:"PT_EVENT"})).toBe("/?ptEvent=task#operational-workspaces");
    expect(myWorkLink({...item,source:"RISK_REVIEW"})).toBe("/?riskRecord=task#operational-workspaces");
    expect(myWorkLink({...item,source:"MANAGEMENT_REVIEW"})).toBe("/?managementReview=parent&managementReviewAction=task#operational-workspaces");
  });
});

describe("worklist pagination recovery",()=>{
  it.each([[3,26,25,2],[2,0,25,1],[2,26,25,2],[1,0,25,1],[10000,1000000,25,10000]])("recovers page %i with %i current results", (page,matched,size,expected)=>{
    expect(recoverWorkPage(page,matched,size)).toBe(expected);
  });
  it("reports the bounded page limit",()=>{
    expect(workPageCount(0,25)).toBe(1);
    expect(workPageCount(25,25)).toBe(1);
    expect(workPageCount(26,25)).toBe(2);
    expect(workPageCount(1000000,25)).toBe(10000);
  });
});
