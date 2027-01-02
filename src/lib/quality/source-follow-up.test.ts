import { describe,expect,it,vi } from "vitest";
import type { AuthorizationContext } from "../security/authorization";
import { canLinkQualityFollowUp,canReadQualityFollowUp,requiresExplicitFollowUpSeverity,linkedFollowUpAllowsCompletion,QualityFollowUpService,sourceFollowUpUrl,type QualityFollowUpStore,type QualitySourceFollowUp } from "./source-follow-up";
import { canRecordRiskAssessment,riskAssessmentInput,riskSeverity,RiskRegisterService,type RiskRegisterStore } from "./risk-register";

const org="tenant",actor="actor";
const context=(...permissions:string[]):AuthorizationContext=>({organizationId:org,userId:actor,userState:"ACTIVE",
  grants:permissions.map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))});
const quality=context("quality_event.read","quality_event.manage");
const both=context("quality_event.read","quality_event.manage","audit.read","audit.manage");
const followUp:QualitySourceFollowUp={eventId:"event",eventNumber:"QE-1",status:"OPEN",severity:"HIGH",totalActions:1,openActions:1,awaitingEffectiveness:0,signedClosed:false};
describe("shared quality follow-up",()=>{
  it("requires appropriate QA or lab-test permissions and explicit severity only when creating a lab/QA event",async()=>{
    const store:QualityFollowUpStore={options:vi.fn(async()=>null),link:vi.fn(async()=>({followUp,created:true,linked:true}))};
    const service=new QualityFollowUpService(store);
    const qa=context("qa.read","qa.manage","quality_event.read","quality_event.manage");
    const lab=context("lab_test.read","lab_test.manage","quality_event.read","quality_event.manage");
    const command={source:"QA_MEASUREMENT",sourceId:"MEASURE",operation:"CREATE",reason:"Investigate"} as const;
    expect(()=>service.link(quality,{...command,severity:"HIGH"})).toThrow("Access denied");
    expect(()=>service.link(qa,command)).toThrow("severity");
    await service.link(qa,{...command,severity:"HIGH"});
    expect(store.link).toHaveBeenCalledWith(org,actor,{...command,sourceId:"measure",severity:"HIGH"});
    expect(canLinkQualityFollowUp(qa,"VALIDATION_RESULT")).toBe(false);
    expect(canLinkQualityFollowUp(lab,"VALIDATION_RESULT")).toBe(true);
    expect(canLinkQualityFollowUp(lab,"PROFICIENCY_TESTING")).toBe(true);
    expect(canReadQualityFollowUp(context("lab_test.read"),"VALIDATION_RESULT")).toBe(false);
    expect(requiresExplicitFollowUpSeverity("RISK_RECORD")).toBe(false);
    expect(()=>service.link(both,{...command,source:"AUDIT_FINDING",severity:"LOW"})).toThrow("severity");
  });

  it("requires both source and quality read and manage grants for linking",()=>{
    expect(canReadQualityFollowUp(quality,"AUDIT_FINDING")).toBe(false);
    expect(canReadQualityFollowUp(context("audit.read","quality_event.read"),"AUDIT_FINDING")).toBe(true);
    expect(canLinkQualityFollowUp(context("audit.read","quality_event.read","audit.manage"),"AUDIT_FINDING")).toBe(false);
    expect(canLinkQualityFollowUp(both,"AUDIT_FINDING")).toBe(true);
    expect(canLinkQualityFollowUp(quality,"RISK_RECORD")).toBe(true);
    expect(canLinkQualityFollowUp(both,"MANAGEMENT_REVIEW_ACTION")).toBe(false);
    expect(canLinkQualityFollowUp({...both,grants:both.grants.map(g=>({...g,scopeType:"SITE",scopeId:"site"}))},"AUDIT_FINDING")).toBe(false);
  });
  it("authorizes operational sources independently, respects competency entitlement, and requires explicit severity",async()=>{
    const store:QualityFollowUpStore={options:vi.fn(async()=>null),link:vi.fn(async()=>({followUp,created:true,linked:true}))};
    const service=new QualityFollowUpService(store);
    for(const [source,permission] of [["EQUIPMENT_HOLD","equipment"],["EQUIPMENT_SERVICE","equipment"],
      ["COMPETENCY_ASSESSMENT","training"],["SUPPLIER_QUALIFICATION","procurement"],["MATERIAL_LOT_DISPOSITION","inventory"],["MATERIAL_RECALL_IMPACT","inventory"]] as const){
      const authorized=context("quality_event.read","quality_event.manage",permission+".read",permission+".manage");
      const command={source,sourceId:"SOURCE",operation:"CREATE",reason:"Investigate"} as const;
      expect(canReadQualityFollowUp(quality,source)).toBe(false);
      expect(canLinkQualityFollowUp(context("quality_event.read",permission+".read"),source)).toBe(false);
      expect(()=>service.link(authorized,command)).toThrow("severity");
      await service.link(authorized,{...command,severity:"HIGH"});
    }
    const unlicensed={...context("quality_event.read","quality_event.manage","training.read","training.manage"),competencyEntitled:false};
    expect(canReadQualityFollowUp(unlicensed,"COMPETENCY_ASSESSMENT")).toBe(false);
    expect(()=>service.options(unlicensed,"COMPETENCY_ASSESSMENT","ASSESSMENT")).toThrow("Access denied");
  });
  it("uses session scope and normalizes source key and reason; rejects missing grants and blank reasons",async()=>{
    const store:QualityFollowUpStore={options:vi.fn(async()=>null),link:vi.fn(async()=>({followUp,created:false,linked:true}))};
    const service=new QualityFollowUpService(store);
    expect(()=>service.options(quality,"AUDIT_FINDING","ABC")).toThrow("Access denied");
    await service.options(both,"AUDIT_FINDING","ABC","  QE ");
    expect(store.options).toHaveBeenCalledWith(org,"AUDIT_FINDING","abc",true,"QE");
    const command={source:"AUDIT_FINDING",sourceId:"ABC",operation:"REUSE",eventId:"DEF",reason:"  Same root cause  "} as const;
    expect(()=>service.link(quality,command)).toThrow("Access denied");
    expect(()=>service.link(both,{...command,reason:" "})).toThrow("reason");
    await service.link(both,command);
    expect(store.link).toHaveBeenCalledWith(org,actor,{...command,sourceId:"abc",eventId:"def",reason:"Same root cause"});
  });
  it("uses signed closure rather than a closed label alone",()=>{
    expect(linkedFollowUpAllowsCompletion(null)).toBe(true);
    expect(linkedFollowUpAllowsCompletion({...followUp,status:"CLOSED"})).toBe(false);
    expect(linkedFollowUpAllowsCompletion({...followUp,status:"CLOSED",signedClosed:true})).toBe(true);
    expect(sourceFollowUpUrl("a/b")).toBe("/?qualityEvent=a%2Fb#operational-workspaces");
  });
});
describe("versioned risk register",()=>{
  const assessment={disposition:"OPEN",likelihood:4,impact:4,controls:"  Current controls ",rationale:" Rationale ",ownerUserId:"owner",reviewDueAt:"2027-01-05"} as const;
  it("validates scoring, calendar dates and explicit rationale",()=>{
    expect([1,4,5,9,10,16,17,25].map(riskSeverity)).toEqual(["LOW","LOW","MEDIUM","MEDIUM","HIGH","HIGH","CRITICAL","CRITICAL"]);
    expect(riskAssessmentInput(assessment)).toMatchObject({controls:"Current controls",rationale:"Rationale"});
    for(const patch of [{likelihood:0},{impact:6},{likelihood:1.5},{reviewDueAt:"2027-02-30"},{rationale:" "},{controls:" "}]){
      expect(()=>riskAssessmentInput({...assessment,...patch})).toThrow("valid assessment");
    }
    expect(canRecordRiskAssessment("OPEN","ACCEPTED",followUp)).toBe(false);
    expect(canRecordRiskAssessment("MITIGATING","MONITORING",followUp)).toBe(true);
    expect(canRecordRiskAssessment("MONITORING","RETIRED",{...followUp,status:"CLOSED",signedClosed:true})).toBe(true);
    expect(canRecordRiskAssessment("RETIRED","OPEN",null)).toBe(false);
  });
  it("uses session-derived organization and actor and enforces permissions and revision bounds", async()=>{
    const store:RiskRegisterStore={list:vi.fn(async()=>({rows:[],counts:{all:0,current:0,high:0,overdue:0,dueSoon:0,retired:0},total:0,page:1,pageSize:50 as const,filters:{view:"CURRENT" as const,owner:"ALL" as const,search:""},asOf:"2027-01-01",observedAt:"2027-01-01T00:00:00Z",canManage:false,ownerUserId:null})),options:vi.fn(async()=>({owners:[],canManage:false})),export:vi.fn(async()=>({csv:"",sha256:"digest",rowCount:0})),detail:vi.fn(async()=>null),
      create:vi.fn(async()=>({id:"risk",revision:1})),revise:vi.fn(async()=>({id:"risk",revision:2}))};
    const service=new RiskRegisterService(store),reader=context("quality_event.read");
    const create={...assessment,riskNumber:" R-1 ",title:" Test ",process:" Lab ",description:"Risk"};
    expect(()=>service.create(reader,create)).toThrow("Access denied");
    await service.list(reader);expect(store.list).toHaveBeenCalledWith(org,actor,false,{view:"CURRENT",owner:"ALL",search:"",page:1});
    await service.options(reader);expect(store.options).toHaveBeenCalledWith(org,false);
    expect(()=>service.export(reader,{view:"ALL",owner:"ALL",search:""},"Review")).toThrow("Access denied");
    const manager={...quality,grants:[...quality.grants,...reader.grants]};
    await service.export(manager,{view:"ALL",owner:"MINE",search:""}," Review ");expect(store.export).toHaveBeenCalledWith(org,actor,{view:"ALL",owner:"MINE",search:""},"Review");
    await service.create(quality,create);
    expect(store.create).toHaveBeenCalledWith(org,actor,expect.objectContaining({riskNumber:"R-1",title:"Test",controls:"Current controls"}));
    expect(()=>service.revise(quality,{...assessment,riskId:"risk",expectedRevision:0})).toThrow("revision");
    await service.revise(quality,{...assessment,riskId:"risk",expectedRevision:1});
    expect(store.revise).toHaveBeenCalledWith(org,actor,expect.objectContaining({riskId:"risk",expectedRevision:1}));
  });
});
