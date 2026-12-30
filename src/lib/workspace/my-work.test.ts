import { describe,expect,it } from "vitest";
import { allowedMyWorkSources,myWorkLink,myWorkSources,type MyWorkItem } from "./my-work";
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
    expect(allowedMyWorkSources({...context,grants:["document.review.complete","document.acknowledge","quality_event.read","management_review.read"].map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))},true)).toEqual([...myWorkSources]);
  });
  it("routes to the existing exact source workflows and uses the acknowledgment dialog",()=>{
    const item:MyWorkItem={source:"TRAINING",id:"task",parentId:"parent",reference:"ref",title:"title",stage:"Open",dueOn:null,priority:"UPCOMING"};
    expect(myWorkLink(item)).toBe("/my-training?assignment=task");
    expect(myWorkLink({...item,source:"PERIODIC_REVIEW"})).toBe("/?periodicReviewTask=task");
    expect(myWorkLink({...item,source:"ACKNOWLEDGMENT"})).toBeNull();
    expect(myWorkLink({...item,source:"CAPA"})).toBe("/?qualityEvent=parent&capaAction=task#operational-workspaces");
    expect(myWorkLink({...item,source:"MANAGEMENT_REVIEW"})).toBe("/?managementReview=parent&managementReviewAction=task#operational-workspaces");
  });
});
