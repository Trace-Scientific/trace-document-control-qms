import { evaluateAuthorization, type AuthorizationContext } from "@/lib/security/authorization";

export const myWorkSources = ["TRAINING", "PERIODIC_REVIEW", "ACKNOWLEDGMENT", "CAPA", "MANAGEMENT_REVIEW", "QA_OBJECTIVE", "QA_MEASUREMENT", "RISK_REVIEW", "INTERNAL_AUDIT", "AUDIT_FINDING", "PT_EVENT", "VALIDATION_PROJECT", "EQUIPMENT", "SUPPLIER_QUALIFICATION", "INVENTORY_LOT", "ACCREDITATION_REQUIREMENT"] as const;
export type MyWorkSource = typeof myWorkSources[number];
export const myWorkSourceLabels: Record<MyWorkSource, string> = {
  TRAINING: "Training", PERIODIC_REVIEW: "Periodic document reviews", ACKNOWLEDGMENT: "Acknowledgments",
  CAPA: "CAPA actions", MANAGEMENT_REVIEW: "Management review follow-ups",
  QA_OBJECTIVE:"QA objective reviews", QA_MEASUREMENT:"QA measurement windows", RISK_REVIEW:"Risk reviews", INTERNAL_AUDIT:"Internal audits", AUDIT_FINDING:"Audit findings", PT_EVENT:"Proficiency testing events", VALIDATION_PROJECT:"Validation projects", EQUIPMENT:"Equipment obligations", SUPPLIER_QUALIFICATION:"Supplier qualification reviews", INVENTORY_LOT:"Inventory lot review", ACCREDITATION_REQUIREMENT:"Accreditation evidence follow-up",
};
export const myWorkPriorities = ["OVERDUE", "ATTENTION", "DUE_SOON", "UPCOMING", "WAITING"] as const;
export type MyWorkPriority = typeof myWorkPriorities[number];
export const myWorkPriorityLabels: Record<MyWorkPriority, string> = {
  OVERDUE: "Overdue", ATTENTION: "Needs attention", DUE_SOON: "Due soon", UPCOMING: "Upcoming / undated",
  WAITING: "Awaiting verification",
};
export const myWorkPageSize = 25;
/** Re-enter the last nonempty page when another user completes work between
 * requests. The API still reports its exact observation and original page. */
export function workPageCount(matched:number,pageSize:number):number {
  return Math.min(10000,Math.max(1,Math.ceil(matched/pageSize)));
}
export function recoverWorkPage(page:number,matched:number,pageSize:number):number {
  return Math.min(page,workPageCount(matched,pageSize));
}
export type MyWorkFilter = { source: MyWorkSource | "ALL"; priority: MyWorkPriority | "ALL"; search: string; page: number };
export type MyWorkItem = { source: MyWorkSource; id: string; parentId: string | null; reference: string; title: string; stage: string; dueOn: string | null; priority: MyWorkPriority };
export type MyWorkPage = {
  observedAt: string; availableSources: MyWorkSource[]; sourceCounts: Partial<Record<MyWorkSource, number>>;
  priorityCounts: Partial<Record<MyWorkPriority, number>>; total: number; matched: number;
  page: number; pageSize: number; items: MyWorkItem[];
};

const permissions: Record<Exclude<MyWorkSource,"TRAINING"|"ACCREDITATION_REQUIREMENT">, string> = {
  PERIODIC_REVIEW: "document.review.complete", ACKNOWLEDGMENT: "document.acknowledge",
  CAPA: "quality_event.read", MANAGEMENT_REVIEW: "management_review.read",
  QA_OBJECTIVE:"qa.read", QA_MEASUREMENT:"qa.read", RISK_REVIEW:"quality_event.read", INTERNAL_AUDIT:"audit.read", AUDIT_FINDING:"audit.read", PT_EVENT:"lab_test.read", VALIDATION_PROJECT:"lab_test.read", EQUIPMENT:"equipment.read", SUPPLIER_QUALIFICATION:"procurement.read", INVENTORY_LOT:"inventory.read",
};

/** These queues require organization authorization, as do their existing source endpoints.
 * Learner access is distinct from management permissions and requires an active employee link. */
export function allowedMyWorkSources(context: AuthorizationContext, learnerAvailable: boolean): MyWorkSource[] {
  if (context.userState !== "ACTIVE") return [];
  return myWorkSources.filter(source => source === "TRAINING" ? learnerAvailable : source === "ACCREDITATION_REQUIREMENT" ?
    ["accreditation.read","requirement_evidence.read"].every(permission=>evaluateAuthorization(context,{organizationId:context.organizationId,permission}).allowed) :
    evaluateAuthorization(context, { organizationId: context.organizationId, permission: permissions[source] }).allowed);
}

/** IDs are supplied only by the bounded server projection. Source routes recheck authorization. */
export function myWorkLink(item: MyWorkItem): string | null {
  const id = encodeURIComponent(item.id);
  switch (item.source) {
    case "TRAINING": return `/my-training?assignment=${id}`;
    case "PERIODIC_REVIEW": return `/?periodicReviewTask=${id}`;
    case "ACKNOWLEDGMENT": return null; // Reuses the exact-assignment signature dialog, not a new route.
    case "CAPA": return `/?qualityEvent=${encodeURIComponent(item.parentId ?? "")}&capaAction=${id}#operational-workspaces`;
    case "QA_OBJECTIVE": return "/qa?"+new URLSearchParams({planId:item.parentId??"",section:"objectives",objectiveId:item.id});
    case "QA_MEASUREMENT": return "/qa?"+new URLSearchParams({planId:item.parentId??"",section:"indicators",indicatorId:item.id,...(item.dueOn?{windowEnd:item.dueOn}:{})});
    case "INTERNAL_AUDIT": return `/?audit=${id}#operational-workspaces`;
    case "AUDIT_FINDING": return `/?audit=${encodeURIComponent(item.parentId??"")}&auditFinding=${id}#operational-workspaces`;
    case "ACCREDITATION_REQUIREMENT": return "/?"+new URLSearchParams({accreditationProgram:item.parentId??"",accreditationRequirement:item.id})+"#operational-workspaces";
    case "INVENTORY_LOT": return "/?inspectionTarget=inventory&inventoryLot="+id+"&inventoryLotWork=1#operational-workspaces";
    case "SUPPLIER_QUALIFICATION": return "/?inspectionTarget=suppliers&supplierRecord="+id+"#operational-workspaces";
    case "EQUIPMENT": return "/?inspectionTarget=equipment&equipmentRecord="+id+"#operational-workspaces";
    case "VALIDATION_PROJECT": return `/?validationProject=${id}#operational-workspaces`;
    case "PT_EVENT": return `/?ptEvent=${id}#operational-workspaces`;
    case "RISK_REVIEW": return `/?riskRecord=${id}#operational-workspaces`;
    case "MANAGEMENT_REVIEW": return `/?managementReview=${encodeURIComponent(item.parentId ?? "")}&managementReviewAction=${id}#operational-workspaces`;
  }
}
