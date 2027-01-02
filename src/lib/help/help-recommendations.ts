import type { AuthorizationContext } from "@/lib/security/authorization";

export type HelpRecommendation = {
  key: string;
  label: string;
  description: string;
  query: string;
  context: string;
  articleSlug: string;
};

type RecommendationDefinition = HelpRecommendation & {
  anyPermission: readonly string[];
};

const definitions: readonly RecommendationDefinition[] = [
  { key:"documents", label:"Controlled documents", description:"Create, revise, submit, review, approve, distribute, and acknowledge controlled documents.", query:"controlled document review approval distribution acknowledgement", context:"documents", articleSlug:"controlled-documents", anyPermission:["document.read"] },
  { key:"review-queue", label:"Reviews & approvals", description:"Work assigned document reviews and approvals within your authorized scope.", query:"review approval assignment", context:"review-queue", articleSlug:"review-queue-approvals", anyPermission:["document.review","document.approve","document.review.manage"] },
  { key:"records", label:"Records management", description:"Create, retain, archive, and export governed quality records according to your permissions.", query:"records create archive export", context:"records", articleSlug:"records-management", anyPermission:["record.read"] },
  { key:"personnel", label:"Personnel", description:"Work with people, credentials, qualifications, and governed personnel evidence.", query:"personnel credentials qualifications", context:"personnel", articleSlug:"personnel-credentials-qualifications", anyPermission:["personnel.read"] },
  { key:"training", label:"Training & competency", description:"Review training assignments, completions, competency programs, and assessments.", query:"training competency assignment completion assessment", context:"training", articleSlug:"training-competency", anyPermission:["training.read"] },
  { key:"quality", label:"Quality events", description:"Create, investigate, CAPA, review, and close quality events within your authorized scope.", query:"quality event investigation CAPA closure", context:"quality", articleSlug:"quality-events", anyPermission:["quality_event.read"] },
  { key:"equipment", label:"Equipment operations", description:"Review equipment status, qualification, calibration, maintenance, service, and evidence.", query:"equipment qualification calibration maintenance service", context:"laboratory", articleSlug:"equipment-operations", anyPermission:["equipment.read"] },
  { key:"reporting", label:"Reporting & analytics", description:"Review inspection readiness and generate, finalize, and export governed reports according to your permissions.", query:"reporting finalize export", context:"reporting", articleSlug:"governed-reporting", anyPermission:["report.read"] },
  { key:"billing", label:"Billing and subscription", description:"Review balances, invoices, statements, and subscription access.", query:"billing", context:"billing", articleSlug:"billing-and-subscriptions", anyPermission:["billing.read"] },
  { key:"billing-contacts", label:"Billing contacts and access", description:"Maintain billing contacts and troubleshoot billing access.", query:"billing", context:"billing", articleSlug:"billing-contacts-and-access", anyPermission:["billing.contacts.manage","billing.payment.manage"] },
  { key:"administration", label:"Administration", description:"Review laboratory setup, prepare and assign roles, and configure document controls and workflows.", query:"administration access configuration workflow retention", context:"administration", articleSlug:"tenant-administration", anyPermission:["administration.manage"] },
];

function permissionSet(context: AuthorizationContext) {
  return new Set(context.grants.map((grant) => grant.permission));
}

export function helpRecommendations(context: AuthorizationContext, pageContext = "help"): HelpRecommendation[] {
  if (context.userState !== "ACTIVE") return [];
  const permissions = permissionSet(context);
  const organizationPermissions = new Set(context.grants.filter(grant =>
    grant.scopeType === "ORGANIZATION" && grant.scopeId === null,
  ).map(grant => grant.permission));
  const allowed = definitions.filter(item => item.anyPermission.some(permission =>
    ["documents", "review-queue"].includes(item.context) ? permissions.has(permission) : organizationPermissions.has(permission),
  ));
  return [...allowed].sort((a,b) => {
    const aContext = a.context === pageContext ? 0 : 1;
    const bContext = b.context === pageContext ? 0 : 1;
    if (aContext !== bContext) return aContext - bContext;
    return a.label.localeCompare(b.label);
  }).map(({ key, label, description, query, context, articleSlug }) => ({ key, label, description, query, context, articleSlug }));
}
