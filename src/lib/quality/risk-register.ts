import type { AuthorizationContext } from "../security/authorization";
import { evaluateAuthorization, requireAuthorization } from "../security/authorization";
import type {RiskRegisterFilter,RiskRegisterFilters,RiskRegisterPage,RiskEditorOptions} from "./risk-register-scope";
import type { QualitySourceFollowUp } from "./source-follow-up";
export const riskDispositions=["OPEN","MITIGATING","MONITORING","ACCEPTED","RETIRED"] as const;
export type RiskDisposition=typeof riskDispositions[number];
export type RiskAssessmentInput={disposition:RiskDisposition;likelihood:number;impact:number;controls:string;rationale:string;ownerUserId:string;reviewDueAt:string};
export type RiskAssessment=RiskAssessmentInput&{revision:number;score:number;ownerName:string;recordedAt:string;recordedByName:string};
export type RiskSummary={id:string;riskNumber:string;title:string;process:string;description:string;assessment:RiskAssessment;qualityFollowUp:QualitySourceFollowUp|null};
export type RiskDetail=RiskSummary&{history:RiskAssessment[]};
export class RiskRegisterExportLimit extends Error {}
export type CreateRiskInput=Omit<RiskAssessmentInput,"disposition">&{riskNumber:string;title:string;process:string;description:string};
export type ReviseRiskInput=RiskAssessmentInput&{riskId:string;expectedRevision:number};
export class RiskRegisterError extends Error {}
export function riskSeverity(score:number){return score>=17?"CRITICAL":score>=10?"HIGH":score>=5?"MEDIUM":"LOW";}
export function allowedRiskDispositions(current:RiskDisposition):RiskDisposition[]{
  return current==="RETIRED"?[]:[...riskDispositions];
}
export function canRecordRiskAssessment(current:RiskDisposition,target:RiskDisposition,followUp:QualitySourceFollowUp|null){
  return allowedRiskDispositions(current).includes(target)&&(!["ACCEPTED","RETIRED"].includes(target)||!followUp||followUp.signedClosed);
}
export function riskAssessmentInput(input:RiskAssessmentInput){
  const controls=input.controls.trim(),rationale=input.rationale.trim();
  const date=new Date(input.reviewDueAt+"T00:00:00Z");
  if(!riskDispositions.includes(input.disposition)||!Number.isInteger(input.likelihood)||input.likelihood<1||input.likelihood>5||
    !Number.isInteger(input.impact)||input.impact<1||input.impact>5||!controls||controls.length>5000||!rationale||rationale.length>2000||
    !input.ownerUserId||!/^\d{4}-\d{2}-\d{2}$/.test(input.reviewDueAt)||!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==input.reviewDueAt)throw new RiskRegisterError("Enter a valid assessment, owner, review date and rationale.");
  return {...input,controls,rationale};
}
export interface RiskRegisterStore {
  list(organizationId:string,userId:string,canManage:boolean,filter:RiskRegisterFilter):Promise<RiskRegisterPage>;
  options(organizationId:string,canManage:boolean):Promise<RiskEditorOptions>;
  export(organizationId:string,userId:string,filters:RiskRegisterFilters,reason:string):Promise<{csv:string;sha256:string;rowCount:number}>;
  detail(organizationId:string,riskId:string):Promise<RiskDetail|null>;
  create(organizationId:string,actorUserId:string,input:CreateRiskInput):Promise<{id:string;revision:number}>;
  revise(organizationId:string,actorUserId:string,input:ReviseRiskInput):Promise<{id:string;revision:number}>;
}
export class RiskRegisterService {
  constructor(private readonly store:RiskRegisterStore){}
  list(context:AuthorizationContext,filter:RiskRegisterFilter={view:"CURRENT",owner:"ALL",search:"",page:1}){
    requireAuthorization(context,{organizationId:context.organizationId,permission:"quality_event.read"});
    return this.store.list(context.organizationId,context.userId,evaluateAuthorization(context,{organizationId:context.organizationId,permission:"quality_event.manage"}).allowed,filter);
  }
  options(context:AuthorizationContext){
    requireAuthorization(context,{organizationId:context.organizationId,permission:"quality_event.read"});
    return this.store.options(context.organizationId,evaluateAuthorization(context,{organizationId:context.organizationId,permission:"quality_event.manage"}).allowed);
  }
  export(context:AuthorizationContext,filters:RiskRegisterFilters,reason:string){
    for(const permission of ["quality_event.read","quality_event.manage"])requireAuthorization(context,{organizationId:context.organizationId,permission});
    const why=reason.trim();if(!why||why.length>500)throw new RiskRegisterError("Enter an export reason.");
    return this.store.export(context.organizationId,context.userId,filters,why);
  }
  detail(context:AuthorizationContext,riskId:string){
    requireAuthorization(context,{organizationId:context.organizationId,permission:"quality_event.read"});
    return this.store.detail(context.organizationId,riskId);
  }
  create(context:AuthorizationContext,input:CreateRiskInput){
    requireAuthorization(context,{organizationId:context.organizationId,permission:"quality_event.manage"});
    const assessment=riskAssessmentInput({...input,disposition:"OPEN"});
    const riskNumber=input.riskNumber.trim(),title=input.title.trim(),process=input.process.trim(),description=input.description.trim();
    if(!riskNumber||riskNumber.length>120||!title||title.length>240||!process||process.length>240||!description||description.length>5000)
      throw new RiskRegisterError("Risk number, title, process and description are required.");
    return this.store.create(context.organizationId,context.userId,{...assessment,riskNumber,title,process,description});
  }
  revise(context:AuthorizationContext,input:ReviseRiskInput){
    requireAuthorization(context,{organizationId:context.organizationId,permission:"quality_event.manage"});
    if(!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<1||input.expectedRevision>=2147483647)throw new RiskRegisterError("Invalid risk revision.");
    return this.store.revise(context.organizationId,context.userId,{...input,...riskAssessmentInput(input)});
  }
}
