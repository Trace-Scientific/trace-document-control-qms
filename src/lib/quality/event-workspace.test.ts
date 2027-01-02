import { describe, expect, it, vi } from "vitest";
import { closurePrerequisitesMet, nextQualityStep, QualityEventWorkspaceService, type QualityEventWorkspaceStore } from "./event-workspace";
import type { QualityClosureReadiness } from "./closure";
import type { AuthorizationContext } from "../security/authorization";

const readiness = (changes: Partial<QualityClosureReadiness> = {}): QualityClosureReadiness => ({
  status:"OPEN",hasInvestigation:false,totalActions:0,openActions:0,completedWithoutPass:0,
  nextOpenActionId:null,nextEffectivenessActionId:null,...changes,
});
describe("guided quality event handoff", () => {
  it("follows recorded status and prerequisites without performing a transition", () => {
    expect(nextQualityStep(readiness())).toMatchObject({step:"lifecycle",advance:true,label:"Start investigation"});
    expect(nextQualityStep(readiness({status:"INVESTIGATING"}))).toMatchObject({step:"investigation"});
    expect(nextQualityStep(readiness({status:"INVESTIGATING",hasInvestigation:true}))).toMatchObject({step:"lifecycle",advance:true});
    expect(nextQualityStep(readiness({status:"ACTION_REQUIRED",hasInvestigation:true}))).toMatchObject({step:"capa",createAction:true});
    expect(nextQualityStep(readiness({status:"VERIFICATION",hasInvestigation:false,totalActions:2,openActions:1}))).toMatchObject({step:"investigation"});
    expect(nextQualityStep(readiness({status:"ACTION_REQUIRED",hasInvestigation:true,totalActions:2,openActions:1,nextOpenActionId:"a",completedWithoutPass:1,nextEffectivenessActionId:"b"}))).toMatchObject({step:"capa",actionId:"a"});
    expect(nextQualityStep(readiness({status:"VERIFICATION",hasInvestigation:true,totalActions:1,completedWithoutPass:1,nextEffectivenessActionId:"b"}))).toMatchObject({step:"capa",actionId:"b"});
    expect(nextQualityStep(readiness({status:"ACTION_REQUIRED",hasInvestigation:true,totalActions:1}))).toMatchObject({step:"lifecycle",advance:true});
    expect(nextQualityStep(readiness({status:"VERIFICATION",hasInvestigation:true,totalActions:1}))).toMatchObject({step:"closure"});
    expect(nextQualityStep(readiness({status:"CLOSED"}))).toMatchObject({step:"closure",label:"Review signed closure"});
  });
  it("never offers closure as ready for an incomplete gate or closed record", () => {
    const ready=readiness({status:"VERIFICATION",hasInvestigation:true,totalActions:1});
    expect(closurePrerequisitesMet(ready)).toBe(true);
    for(const changes of [{status:"ACTION_REQUIRED" as const},{status:"CLOSED" as const},{hasInvestigation:false},{totalActions:0},{openActions:1},{completedWithoutPass:1}])
      expect(closurePrerequisitesMet({...ready,...changes})).toBe(false);
  });
});
const context: AuthorizationContext={organizationId:"tenant",userId:"actor",userState:"ACTIVE",grants:[{permission:"quality_event.read",scopeType:"ORGANIZATION",scopeId:null}]};
describe("workspace access",()=>{
  it("passes only authenticated organization and enables owner directory for organization-wide managers",async()=>{
    const store:QualityEventWorkspaceStore={load:vi.fn().mockResolvedValue(null)};
    const service=new QualityEventWorkspaceService(store);
    await service.read(context,"event");
    expect(store.load).toHaveBeenLastCalledWith("tenant","event",false,["RISK_RECORD"]);
    await service.read({...context,grants:[...context.grants,{permission:"quality_event.manage",scopeType:"SITE",scopeId:"site"}]},"event");
    expect(store.load).toHaveBeenLastCalledWith("tenant","event",false,["RISK_RECORD"]);
    await service.read({...context,grants:[...context.grants,{permission:"quality_event.manage",scopeType:"ORGANIZATION",scopeId:null}]},"event");
    expect(store.load).toHaveBeenLastCalledWith("tenant","event",true,["RISK_RECORD"]);
  });
  it("includes only source types the user is authorized to read",async()=>{
    const store:QualityEventWorkspaceStore={load:vi.fn().mockResolvedValue(null)};
    const service=new QualityEventWorkspaceService(store);
    await service.read({...context,grants:[...context.grants,
      {permission:"qa.read",scopeType:"ORGANIZATION",scopeId:null},
      {permission:"lab_test.read",scopeType:"SITE",scopeId:"site"}]},"event");
    expect(store.load).toHaveBeenLastCalledWith("tenant","event",false,["RISK_RECORD","QA_MEASUREMENT"]);
  });
  it("denies missing, scoped-only and inactive read access without touching the store",()=>{
    const store:QualityEventWorkspaceStore={load:vi.fn()};
    const service=new QualityEventWorkspaceService(store);
    for(const unauthorized of [{...context,grants:[]},{...context,userState:"SUSPENDED" as const},{...context,grants:[{permission:"quality_event.read",scopeType:"SITE" as const,scopeId:"site"}]}])
      expect(()=>service.read(unauthorized,"event")).toThrow("Access denied");
    expect(store.load).not.toHaveBeenCalled();
  });
});
