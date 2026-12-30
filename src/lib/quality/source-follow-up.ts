import { evaluateAuthorization, requireAuthorization, type AuthorizationContext } from "../security/authorization";
import type { QualityEventStatus, QualityEventSeverity } from "./events";

export const qualityFollowUpSources = ["AUDIT_FINDING", "MANAGEMENT_REVIEW_ACTION", "RISK_RECORD", "QA_MEASUREMENT", "PROFICIENCY_TESTING", "VALIDATION_RESULT", "EQUIPMENT_SERVICE", "EQUIPMENT_HOLD", "COMPETENCY_ASSESSMENT", "SUPPLIER_QUALIFICATION", "MATERIAL_LOT_DISPOSITION", "MATERIAL_RECALL_IMPACT"] as const;
export type QualityFollowUpSource = typeof qualityFollowUpSources[number];
export type QualitySourceFollowUp = {
  eventId: string; eventNumber: string; status: QualityEventStatus; severity: QualityEventSeverity;
  totalActions: number; openActions: number; awaitingEffectiveness: number; signedClosed: boolean;
};
export type QualityFollowUpCandidate = { id: string; eventNumber: string; summary: string; status: QualityEventStatus; signedClosed: boolean };
export type QualityFollowUpOptions = { followUp: QualitySourceFollowUp | null; canLink: boolean; candidates: QualityFollowUpCandidate[] };
export type QualityFollowUpCommand = { source: QualityFollowUpSource; sourceId: string; reason: string } &
  ({ operation: "CREATE"; severity?: QualityEventSeverity } | { operation: "REUSE"; eventId: string });
export type QualityFollowUpReceipt = { followUp: QualitySourceFollowUp; created: boolean; linked: boolean };
export class QualityFollowUpError extends Error {}
const sourcePermissions: Record<QualityFollowUpSource, [string,string]> = {
  AUDIT_FINDING:["audit.read","audit.manage"], MANAGEMENT_REVIEW_ACTION:["management_review.read","management_review.manage"],
  RISK_RECORD:["quality_event.read","quality_event.manage"],
  QA_MEASUREMENT:["qa.read","qa.manage"], PROFICIENCY_TESTING:["lab_test.read","lab_test.manage"], VALIDATION_RESULT:["lab_test.read","lab_test.manage"],
  EQUIPMENT_SERVICE:["equipment.read","equipment.manage"], EQUIPMENT_HOLD:["equipment.read","equipment.manage"],
  COMPETENCY_ASSESSMENT:["training.read","training.manage"], SUPPLIER_QUALIFICATION:["procurement.read","procurement.manage"],
  MATERIAL_LOT_DISPOSITION:["inventory.read","inventory.manage"], MATERIAL_RECALL_IMPACT:["inventory.read","inventory.manage"],
};
export function requiresExplicitFollowUpSeverity(source:QualityFollowUpSource) {
  return source==="QA_MEASUREMENT"||source==="PROFICIENCY_TESTING"||source==="VALIDATION_RESULT"||source==="EQUIPMENT_SERVICE"||source==="EQUIPMENT_HOLD"||source==="COMPETENCY_ASSESSMENT"||source==="SUPPLIER_QUALIFICATION"||source==="MATERIAL_LOT_DISPOSITION"||source==="MATERIAL_RECALL_IMPACT";
}
export function canReadQualityFollowUp(context: AuthorizationContext, source: QualityFollowUpSource) {
  if(source==="COMPETENCY_ASSESSMENT"&&context.competencyEntitled===false)return false;
  return [sourcePermissions[source][0],"quality_event.read"].every(permission => evaluateAuthorization(context,{organizationId:context.organizationId,permission}).allowed);
}
export function canLinkQualityFollowUp(context: AuthorizationContext, source: QualityFollowUpSource) {
  return canReadQualityFollowUp(context,source) && [sourcePermissions[source][1],"quality_event.manage"].every(permission =>
    evaluateAuthorization(context,{organizationId:context.organizationId,permission}).allowed);
}
export interface QualityFollowUpStore {
  options(organizationId:string,source:QualityFollowUpSource,sourceId:string,canLink:boolean,query:string):Promise<QualityFollowUpOptions|null>;
  link(organizationId:string,actorUserId:string,command:QualityFollowUpCommand):Promise<QualityFollowUpReceipt>;
}
export class QualityFollowUpService {
  constructor(private readonly store:QualityFollowUpStore) {}
  options(context:AuthorizationContext,source:QualityFollowUpSource,sourceId:string,query="") {
    if(!canReadQualityFollowUp(context,source))throw new Error("Access denied");
    requireAuthorization(context,{organizationId:context.organizationId,permission:sourcePermissions[source][0]});
    requireAuthorization(context,{organizationId:context.organizationId,permission:"quality_event.read"});
    return this.store.options(context.organizationId,source,sourceId.toLowerCase(),canLinkQualityFollowUp(context,source),query.trim().slice(0,120));
  }
  link(context:AuthorizationContext,command:QualityFollowUpCommand) {
    if(!canLinkQualityFollowUp(context,command.source))throw new Error("Access denied");
    if(command.operation==="CREATE"){
      const explicit=requiresExplicitFollowUpSeverity(command.source);
      if(explicit?!["LOW","MEDIUM","HIGH","CRITICAL"].includes(command.severity??""):command.severity!==undefined)
        throw new QualityFollowUpError("Select a valid severity for this source, or use its established assessment.");
    }
    const reason=command.reason.trim();
    if(!reason||reason.length>2000)throw new QualityFollowUpError("A reason for the quality follow-up is required.");
    return this.store.link(context.organizationId,context.userId,{...command,sourceId:command.sourceId.toLowerCase(),reason,...(command.operation==="REUSE"?{eventId:command.eventId.toLowerCase()}:{})});
  }
}

export function sourceFollowUpUrl(eventId:string) {return `/?qualityEvent=${encodeURIComponent(eventId)}#operational-workspaces`;}
export function linkedFollowUpAllowsCompletion(followUp:QualitySourceFollowUp|null|undefined) {return !followUp || followUp.signedClosed;}
