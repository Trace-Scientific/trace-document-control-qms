import { evaluateAuthorization, type AuthorizationContext } from "@/lib/security/authorization";
import { myWorkLink, myWorkSources, type MyWorkFilter, type MyWorkItem, type MyWorkPage, type MyWorkSource } from "./my-work";

const oversightPermissions: Record<MyWorkSource, readonly string[]> = {
  TRAINING: ["training.read", "training.manage"],
  PERIODIC_REVIEW: ["document.read", "document.review.manage"],
  ACKNOWLEDGMENT: ["document.read", "document.distribute"],
  CAPA: ["quality_event.read", "quality_event.manage"],
  MANAGEMENT_REVIEW: ["management_review.read", "management_review.manage"],
  QA_OBJECTIVE:["qa.read","qa.manage"], QA_MEASUREMENT:["qa.read","qa.manage"], RISK_REVIEW:["quality_event.read","quality_event.manage"],
  INTERNAL_AUDIT:["audit.read","audit.manage"], AUDIT_FINDING:["audit.read","audit.manage"], PT_EVENT:["lab_test.read","lab_test.manage"], VALIDATION_PROJECT:["lab_test.read","lab_test.manage"], EQUIPMENT:["equipment.read","equipment.manage"], SUPPLIER_QUALIFICATION:["procurement.read","procurement.manage"], INVENTORY_LOT:["inventory.read","inventory.manage"], ACCREDITATION_REQUIREMENT:["accreditation.read","requirement_evidence.read","requirement_evidence.manage"],
};
function hasOrganizationGrant(context: AuthorizationContext, permission: string) {
  return evaluateAuthorization(context, { organizationId: context.organizationId, permission }).allowed;
}
/** Source management endpoints currently require organization authority.
 * Employee job assignments are filters, not authorization grants for source records. */
export function allowedSupervisorSources(context: AuthorizationContext): MyWorkSource[] {
  return myWorkSources.filter(source => oversightPermissions[source].every(permission => hasOrganizationGrant(context, permission)));
}
export function canFilterSupervisorPersonnel(context: AuthorizationContext) {
  return hasOrganizationGrant(context, "personnel.read");
}
export type SupervisorWorkFilter = MyWorkFilter & { employeeId?: string; siteId?: string; departmentId?: string };
export type SupervisorWorkItem = MyWorkItem & { owner: string };
export type SupervisorOption = { id: string; label: string };
export type SupervisorWorkPage = Omit<MyWorkPage,"items"> & {
  items: SupervisorWorkItem[];
  personnelFilters: boolean;
  options: { employees: SupervisorOption[]; sites: SupervisorOption[]; departments: SupervisorOption[]; truncated: boolean };
};
/** Manager navigation must never open another employee's personal signature or learner flow. */
export function supervisorWorkLink(item: MyWorkItem): {href:string;label:string} {
  const id=encodeURIComponent(item.id);
  switch(item.source){
    case "TRAINING": return {href:"/?inspectionTarget=training&supervisorTraining="+id+"#training-assignment-list",label:"Training management"};
    case "PERIODIC_REVIEW": return {href:"/?supervisorPeriodicReview="+id,label:"Open periodic review"};
    case "ACKNOWLEDGMENT": return {href:"/?supervisorAcknowledgment="+id,label:"Open acknowledgment oversight"};
    case "CAPA": return {href:"/?qualityEvent="+encodeURIComponent(item.parentId??"")+"&capaAction="+id+"#operational-workspaces",label:"CAPA action"};
    case "QA_OBJECTIVE": return {href:myWorkLink(item)!,label:"Open objective review"};
    case "QA_MEASUREMENT": return {href:myWorkLink(item)!,label:"Open measurement schedule"};
    case "INTERNAL_AUDIT": return {href:myWorkLink(item)!,label:"Open audit"};
    case "AUDIT_FINDING": return {href:myWorkLink(item)!,label:"Open audit finding"};
    case "ACCREDITATION_REQUIREMENT": return {href:myWorkLink(item)!,label:"Open accreditation requirement"};
    case "INVENTORY_LOT": return {href:myWorkLink(item)!,label:"Open lot review"};
    case "SUPPLIER_QUALIFICATION": return {href:myWorkLink(item)!,label:"Open supplier qualification"};
    case "EQUIPMENT": return {href:myWorkLink(item)!,label:"Open equipment record"};
    case "VALIDATION_PROJECT": return {href:myWorkLink(item)!,label:"Open validation project"};
    case "PT_EVENT": return {href:myWorkLink(item)!,label:"Open PT event"};
    case "RISK_REVIEW": return {href:myWorkLink(item)!,label:"Open risk register"};
    case "MANAGEMENT_REVIEW": return {href:"/?managementReview="+encodeURIComponent(item.parentId??"")+"&managementReviewAction="+id+"#operational-workspaces",label:"Review follow-up"};
  }
}
