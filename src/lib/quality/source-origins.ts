import type { QualityFollowUpSource } from "./source-follow-up";
export type QualitySourceOrigin = { source:QualityFollowUpSource; sourceId:string; parentId:string; secondaryId:string|null; label:string };
export function qualitySourceOriginUrl(origin:QualitySourceOrigin){
  const id=encodeURIComponent(origin.sourceId),parent=encodeURIComponent(origin.parentId);
  switch(origin.source){
    case "AUDIT_FINDING":return `/?audit=${parent}#operational-workspaces`;
    case "MANAGEMENT_REVIEW_ACTION":return `/?managementReview=${parent}&managementReviewAction=${id}#operational-workspaces`;
    case "RISK_RECORD":return `/?riskRecord=${id}#operational-workspaces`;
    case "QA_MEASUREMENT":return `/qa?planId=${parent}&section=indicators&indicatorId=${encodeURIComponent(origin.secondaryId??"")}&measurementId=${id}`;
    case "PROFICIENCY_TESTING":return `/?ptEvent=${id}#operational-workspaces`;
    case "EQUIPMENT_SERVICE":case "EQUIPMENT_HOLD":case "COMPETENCY_ASSESSMENT":case "SUPPLIER_QUALIFICATION":case "MATERIAL_LOT_DISPOSITION":case "MATERIAL_RECALL_IMPACT":
      return `/?operationalSource=${origin.source}&sourceId=${id}#operational-workspaces`;
    case "VALIDATION_RESULT":return `/?validationProject=${parent}#operational-workspaces`;
  }
}
