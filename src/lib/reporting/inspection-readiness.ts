import { z } from "zod";
import { evaluateAuthorization,requireAuthorization,type AuthorizationContext } from "../security/authorization";

// Each category requires its own organization-level source grants in addition
// to reporting access. Do not infer inspection readiness from role names.
export const readinessSources=["DOCUMENTS","TRAINING","COMPETENCY","QUALITY_CAPA","RISK","QA","MANAGEMENT_REVIEW","AUDITS","ACCREDITATION","PT","VALIDATION","EQUIPMENT","INVENTORY_QUALITY","SUPPLIERS","PERSONNEL","COMPETENCY_COVERAGE","QA_SCHEDULE"] as const;
export type ReadinessSource=typeof readinessSources[number];
export const readinessSourceInfo:Record<ReadinessSource,{label:string;permissions:string[];workspace:string;description:string}>={
  DOCUMENTS:{label:"Document control",permissions:["document.read","document.review.manage"],workspace:"governed-reporting",description:"Pending periodic reviews of current effective versions."},
  TRAINING:{label:"Training",permissions:["training.read"],workspace:"training",description:"Assigned training, including overdue completion."},
  COMPETENCY:{label:"Competency",permissions:["training.read"],workspace:"competency",description:"Recorded nonqualifying assessments without completed remediation."},
  QUALITY_CAPA:{label:"Quality events & CAPA",permissions:["quality_event.read"],workspace:"quality",description:"Open events, open corrective actions, and completed actions awaiting a passing effectiveness check."},
  RISK:{label:"Risk register",permissions:["quality_event.read"],workspace:"risk",description:"Current risks with overdue review or high/critical active scores."},
  QA:{label:"QA indicators",permissions:["qa.read","quality_event.read"],workspace:"qa",description:"Warning or outside-limit measurement records without signed linked quality closure. Review whether corrective follow-up is warranted."},
  QA_SCHEDULE:{label:"QA schedule coverage",permissions:["qa.read"],workspace:"qa",description:"Due or overdue unrecorded objective reviews and each approved indicator’s earliest incomplete measurement window, including prior years. No-data records count as recorded coverage, not satisfactory performance."},
  MANAGEMENT_REVIEW:{label:"Management review",permissions:["management_review.read"],workspace:"management-review",description:"Uncompleted follow-up actions for in-progress or completed management reviews."},
  AUDITS:{label:"Internal audits",permissions:["audit.read"],workspace:"audits",description:"Open and under-review audit findings."},
  ACCREDITATION:{label:"Accreditation evidence",permissions:["accreditation.read","requirement_evidence.read"],workspace:"audits",description:"Active-program requirements with evidence or internal assessment gaps, unavailable owners, or current evidence expiring within 30 days."},
  PT:{label:"Proficiency testing",permissions:["lab_test.read"],workspace:"pt",description:"Scheduled/open events, submitted events awaiting score and scored events awaiting closure, including assignment and submission-deadline gaps."},
  VALIDATION:{label:"Validation",permissions:["lab_test.read"],workspace:"validation",description:"Draft and in-progress validation projects, assignment gaps, target dates, missing or failed criteria and passing results awaiting completion."},
  EQUIPMENT:{label:"Equipment",permissions:["equipment.read"],workspace:"equipment",description:"Uncleared compliance holds, open recalls, missing or overdue required active equipment schedules and accountability gaps."},
  INVENTORY_QUALITY:{label:"Inventory & recalls",permissions:["inventory.read","quality_event.read"],workspace:"inventory",description:"Pending receipt and quarantine disposition, expiry and accountability gaps, and open recall impact reviews."},
  COMPETENCY_COVERAGE:{label:"Required competency coverage",permissions:["training.read","personnel.read"],workspace:"competency",description:"Current required employee–program pairs with missing initial assessments, nonqualifying or expired decisions, or assessment deadlines within 30 UTC days or past due. Separate from historical remediation records."},
  PERSONNEL:{label:"Personnel renewal",permissions:["personnel.read"],workspace:"personnel",description:"Active employees’ recorded, unsuperseded credentials and qualifications expiring within 30 UTC calendar days or already expired. Not a qualification determination."},
  SUPPLIERS:{label:"Supplier qualification",permissions:["procurement.read"],workspace:"suppliers",description:"Active suppliers with qualification, review-date or accountability gaps; reviews due within 30 days."},
};

export const readinessPreviewLimit=10;
export const readinessPacketLimit=50;
export const readinessPageSize=50;
export const readinessDisclaimer="This is an internal readiness snapshot, not a compliance determination or certification. Counts describe the selected register records, not unique incidents; different categories can refer to the same quality event. A zero count does not establish compliance or complete evidence. Source records remain authoritative.";
export const readinessSelection=z.array(z.enum(readinessSources)).min(1).max(readinessSources.length).refine(s=>new Set(s).size===s.length,"Select each category only once");
export const readinessItemSchema=z.object({
  id:z.uuid(),parentId:z.uuid().nullable(),secondaryId:z.uuid().nullable(),reference:z.string().max(300),
  issue:z.string().max(120),dueOn:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),attention:z.boolean(),
});
export type ReadinessItem=z.infer<typeof readinessItemSchema>;
export type ReadinessSection={
  source:ReadinessSource;total:number;overdue:number;byIssue:{issue:string;count:number}[];items:ReadinessItem[];
};
export type ReadinessView={asOf:string;sections:ReadinessSection[];canCapture:boolean};
export const packetSchema=z.object({
  schemaVersion:z.literal(1),id:z.uuid(),organizationId:z.uuid(),organizationName:z.string(),capturedAt:z.iso.datetime(),
  sourceKeys:readinessSelection,recordLimit:z.literal(readinessPacketLimit),
  sections:z.array(z.object({source:z.enum(readinessSources),total:z.number().int().nonnegative(),overdue:z.number().int().nonnegative(),
    byIssue:z.array(z.object({issue:z.string(),count:z.number().int().nonnegative()})),items:z.array(readinessItemSchema).max(readinessPacketLimit)})).max(readinessSources.length),
});
export type ReadinessPacket=z.infer<typeof packetSchema>;
export function allowedReadinessSources(context:AuthorizationContext){
  const {organizationId}=context;
  if(!evaluateAuthorization(context,{organizationId,permission:"report.read"}).allowed)return [];
  return readinessSources.filter(source=>(!["COMPETENCY","COMPETENCY_COVERAGE"].includes(source)||context.competencyEntitled!==false)&&
    readinessSourceInfo[source].permissions.every(permission=>evaluateAuthorization(context,{organizationId,permission}).allowed));
}
export function requireReadinessSources(context:AuthorizationContext,selected:readonly ReadinessSource[]){
  requireAuthorization(context,{organizationId:context.organizationId,permission:"report.read"});
  const allowed=allowedReadinessSources(context);
  if(!selected.length||new Set(selected).size!==selected.length||selected.some(source=>!allowed.includes(source)))throw new Error("Access denied");
}
export function canCaptureReadiness(context:AuthorizationContext){
  return allowedReadinessSources(context).length>0&&evaluateAuthorization(context,{organizationId:context.organizationId,permission:"report.export"}).allowed;
}
const home=(parameters:Record<string,string>)=>"/?"+new URLSearchParams(parameters)+"#operational-workspaces";
export function readinessItemUrl(source:ReadinessSource,item:ReadinessItem){
  const parent=item.parentId??item.id;
  switch(source){
    case "DOCUMENTS":return "/?"+new URLSearchParams({supervisorPeriodicReview:item.id});
    case "TRAINING":return home({inspectionTarget:"training",trainingAssignment:item.id});
    case "QUALITY_CAPA":return home({qualityEvent:parent,...(item.id!==parent?{capaAction:item.id}:{})});
    case "RISK":return home({riskRecord:item.id});
    case "MANAGEMENT_REVIEW":return home({managementReview:parent,managementReviewAction:item.id});
    case "AUDITS":return home({audit:parent,auditFinding:item.id});
    case "ACCREDITATION":return home({accreditationProgram:parent,accreditationRequirement:item.id});
    case "PT":return home({ptEvent:item.id});
    case "VALIDATION":return home({validationProject:parent});
    case "QA_SCHEDULE":return "/qa?"+new URLSearchParams(item.secondaryId?{planId:parent,section:"indicators",indicatorId:item.secondaryId,...(item.dueOn?{windowEnd:item.dueOn}:{})}:{planId:parent,section:"objectives",objectiveId:item.id});
    case "QA":return "/qa?"+new URLSearchParams({planId:parent,section:"indicators",indicatorId:item.secondaryId??"",measurementId:item.id});
    case "COMPETENCY_COVERAGE":return home({inspectionTarget:"competency-requirements",competencyProgram:item.id,competencyEmployee:parent});
    case "COMPETENCY":return home({inspectionTarget:"competency",competencyAssessment:item.id});
    case "EQUIPMENT":return home({inspectionTarget:"equipment",equipmentRecord:parent,...(item.issue==="Uncleared equipment compliance hold"?{equipmentHold:item.id}:{})});
    case "PERSONNEL":return item.issue.endsWith("credential")?home({inspectionTarget:"personnel-credentials",personnelCredential:item.id}):home({inspectionTarget:"personnel-qualifications",personnelQualification:item.id});
    case "SUPPLIERS":return home({inspectionTarget:"suppliers",supplierRecord:item.id});
    case "INVENTORY_QUALITY":return item.issue==="Open recall impact"?home({operationalSource:"MATERIAL_RECALL_IMPACT",sourceId:item.id}):home({inspectionTarget:"inventory",inventoryLot:item.id,inventoryLotWork:"1"});
  }
}
