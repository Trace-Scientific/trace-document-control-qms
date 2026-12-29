import { evaluateAuthorization, requireAuthorization, type AuthorizationContext } from "../security/authorization";
import type { QualityEventStatus, QualityEventSeverity } from "./events";

export const qualityFollowUpSources = ["AUDIT_FINDING", "MANAGEMENT_REVIEW_ACTION", "RISK_RECORD"] as const;
export type QualityFollowUpSource = typeof qualityFollowUpSources[number];
export type QualitySourceFollowUp = {
  eventId: string; eventNumber: string; status: QualityEventStatus; severity: QualityEventSeverity;
  totalActions: number; openActions: number; awaitingEffectiveness: number; signedClosed: boolean;
};
export type QualityFollowUpCandidate = { id: string; eventNumber: string; summary: string; status: QualityEventStatus; signedClosed: boolean };
export type QualityFollowUpOptions = { followUp: QualitySourceFollowUp | null; canLink: boolean; candidates: QualityFollowUpCandidate[] };
export type QualityFollowUpCommand = { source: QualityFollowUpSource; sourceId: string; reason: string } &
  ({ operation: "CREATE" } | { operation: "REUSE"; eventId: string });
export type QualityFollowUpReceipt = { followUp: QualitySourceFollowUp; created: boolean; linked: boolean };
export class QualityFollowUpError extends Error {}
const sourcePermissions: Record<QualityFollowUpSource, [string,string]> = {
  AUDIT_FINDING:["audit.read","audit.manage"], MANAGEMENT_REVIEW_ACTION:["management_review.read","management_review.manage"],
  RISK_RECORD:["quality_event.read","quality_event.manage"],
};
export function canReadQualityFollowUp(context: AuthorizationContext, source: QualityFollowUpSource) {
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
    requireAuthorization(context,{organizationId:context.organizationId,permission:sourcePermissions[source][0]});
    requireAuthorization(context,{organizationId:context.organizationId,permission:"quality_event.read"});
    return this.store.options(context.organizationId,source,sourceId.toLowerCase(),canLinkQualityFollowUp(context,source),query.trim().slice(0,120));
  }
  link(context:AuthorizationContext,command:QualityFollowUpCommand) {
    if(!canLinkQualityFollowUp(context,command.source))throw new Error("Access denied");
    const reason=command.reason.trim();
    if(!reason||reason.length>2000)throw new QualityFollowUpError("A reason for the quality follow-up is required.");
    return this.store.link(context.organizationId,context.userId,{...command,sourceId:command.sourceId.toLowerCase(),reason,...(command.operation==="REUSE"?{eventId:command.eventId.toLowerCase()}:{})});
  }
}

export function sourceFollowUpUrl(eventId:string) {return `/?qualityEvent=${encodeURIComponent(eventId)}#operational-workspaces`;}
export function linkedFollowUpAllowsCompletion(followUp:QualitySourceFollowUp|null|undefined) {return !followUp || followUp.signedClosed;}
