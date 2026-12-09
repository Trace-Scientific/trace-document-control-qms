export const requirementSourceKinds = [
  "QA_PLAN", "PT_EVENT", "VALIDATION_PROJECT", "MANAGEMENT_REVIEW", "AUDIT", "QUALITY_EVENT",
] as const;

export type RequirementSourceKind = typeof requirementSourceKinds[number];

export const requirementSourceLabels: Record<RequirementSourceKind, string> = {
  QA_PLAN: "QA program",
  PT_EVENT: "Proficiency testing event",
  VALIDATION_PROJECT: "Validation project",
  MANAGEMENT_REVIEW: "Management review",
  AUDIT: "Audit",
  QUALITY_EVENT: "Quality event",
};

export type RequirementSource = { id: string; number: string; title: string; status: string };
export type RequirementSourceLink = {
  id: string;
  sourceId: string;
  sourceKind: RequirementSourceKind;
  requirementCode: string;
  number: string;
  title: string;
  status: string;
  note: string;
  createdAt: string;
};

export function requirementSourceUrl(kind: RequirementSourceKind, sourceId: string) {
  const id = encodeURIComponent(sourceId);
  switch (kind) {
    case "QA_PLAN": return `/qa?planId=${id}`;
    case "PT_EVENT": return `/?ptEvent=${id}#operational-workspaces`;
    case "VALIDATION_PROJECT": return `/?validationProject=${id}#operational-workspaces`;
    case "MANAGEMENT_REVIEW": return `/?managementReview=${id}#operational-workspaces`;
    case "AUDIT": return `/?audit=${id}#operational-workspaces`;
    case "QUALITY_EVENT": return `/?qualityEvent=${id}#quality-event-workspace-heading`;
  }
}
