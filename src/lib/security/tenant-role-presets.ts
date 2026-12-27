export const tenantRolePresets = [
  { name: "Document Reviewer", permissions: ["document.read", "document.review", "document.review.complete"] },
  { name: "Document Approver", permissions: ["document.read", "document.approve"] },
  { name: "Laboratory Technician", permissions: ["document.read", "document.acknowledge"] },
  { name: "QA Plan Approver", permissions: ["qa.read", "qa.approve"] },
  { name: "Billing Viewer", permissions: ["billing.read"] },
  { name: "Billing Contacts Only", permissions: ["billing.contacts.manage"] },
  { name: "Billing Contact Manager", permissions: ["billing.read", "billing.contacts.manage"] },
] as const;

const organizationScopePermissions = new Set<string>([
  "qa.read", "qa.manage", "qa.approve",
  "billing.read", "billing.contacts.manage", "billing.payment.manage", "billing.sandbox.recovery.review",
  "billing.sandbox.financial.review", "billing.sandbox.financial.approve", "billing.sandbox.financial.authorize", "billing.sandbox.financial.assign", "billing.sandbox.financial.rehearse", "billing.sandbox.financial.post", "billing.sandbox.financial.reconcile", "billing.sandbox.recovery.disposition", "billing.sandbox.recovery.retry",
  "billing.sandbox.autopay.consent", "billing.sandbox.autopay.mandate", "billing.sandbox.autopay.schedule", "billing.sandbox.autopay.rehearse", "billing.sandbox.autopay.notice", "billing.sandbox.autopay.followup",
]);

export function roleUsesOnlyOrganizationScope(permissions: readonly string[]) {
  return permissions.length > 0 && permissions.every(key => organizationScopePermissions.has(key));
}
