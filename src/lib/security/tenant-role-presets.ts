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
]);

export function roleUsesOnlyOrganizationScope(permissions: readonly string[]) {
  return permissions.length > 0 && permissions.every(key => organizationScopePermissions.has(key));
}
