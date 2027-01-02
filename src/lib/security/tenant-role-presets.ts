export const tenantRolePresets = [
  { name: "Document Reviewer", permissions: ["document.read", "document.review", "document.review.complete"] },
  { name: "Document Approver", permissions: ["document.read", "document.approve"] },
  { name: "Laboratory Technician", permissions: ["document.read", "document.acknowledge"] },
  { name: "QA Plan Approver", permissions: ["qa.read", "qa.approve"] },
  { name: "Records Coordinator", permissions: ["record.read", "record.create"] },
  { name: "Personnel Coordinator", permissions: ["personnel.read", "personnel.manage"] },
  { name: "Training Coordinator", permissions: ["training.read", "training.manage", "personnel.read"] },
  { name: "Quality Events Viewer", permissions: ["quality_event.read"] },
  { name: "Quality Events Coordinator", permissions: ["quality_event.read", "quality_event.manage"] },
  { name: "Equipment Coordinator", permissions: ["equipment.read", "equipment.manage"] },
  { name: "Inventory Coordinator", permissions: ["inventory.read", "inventory.manage"] },
  { name: "Supplier & Purchasing Coordinator", permissions: ["procurement.read", "procurement.manage"] },
  { name: "Laboratory Methods Coordinator", permissions: ["lab_test.read", "lab_test.manage"] },
  { name: "QA Plan Coordinator", permissions: ["qa.read", "qa.manage"] },
  { name: "Internal Audit Coordinator", permissions: ["audit.read", "audit.manage"] },
  { name: "Accreditation Coordinator", permissions: ["accreditation.read", "accreditation.manage", "requirement_evidence.read", "requirement_evidence.manage"] },
  { name: "Management Review Coordinator", permissions: ["management_review.read", "management_review.manage"] },
  { name: "Reporting Viewer", permissions: ["report.read"] },
  { name: "Reporting Exporter", permissions: ["report.read", "report.export"] },
  { name: "Billing Viewer", permissions: ["billing.read"] },
  { name: "Billing Contacts Only", permissions: ["billing.contacts.manage"] },
  { name: "Billing Contact Manager", permissions: ["billing.read", "billing.contacts.manage"] },
] as const;

const organizationScopePermissions = new Set<string>([
  "qa.read", "qa.manage", "qa.approve",
  "record.read", "record.create", "record.archive", "record.export",
  "personnel.read", "personnel.manage", "training.read", "training.manage",
  "quality_event.read", "quality_event.manage", "quality_event.status",
  "equipment.read", "equipment.manage", "equipment.status",
  "inventory.read", "inventory.manage", "procurement.read", "procurement.manage",
  "lab_test.read", "lab_test.manage", "management_review.read", "management_review.manage",
  "audit.read", "audit.manage", "accreditation.read", "accreditation.manage",
  "requirement_evidence.read", "requirement_evidence.manage", "report.read", "report.manage", "report.export",
  "billing.read", "billing.contacts.manage", "billing.payment.manage", "billing.sandbox.recovery.review",
  "billing.sandbox.financial.review", "billing.sandbox.financial.approve", "billing.sandbox.financial.authorize", "billing.sandbox.financial.assign", "billing.sandbox.financial.rehearse", "billing.sandbox.financial.post", "billing.sandbox.financial.reconcile", "billing.sandbox.recovery.disposition", "billing.sandbox.recovery.retry",
  "billing.sandbox.autopay.consent", "billing.sandbox.autopay.mandate", "billing.sandbox.autopay.schedule", "billing.sandbox.autopay.rehearse", "billing.sandbox.autopay.notice", "billing.sandbox.autopay.followup",
]);

export function roleUsesOnlyOrganizationScope(permissions: readonly string[]) {
  return permissions.length > 0 && permissions.every(key => organizationScopePermissions.has(key));
}

export function sameRolePermissions(left: readonly string[], right: readonly string[]) {
  const keys = new Set(left);
  return keys.size === new Set(right).size && right.every(key => keys.has(key));
}

/** Reuse only an exactly matching role. Do not modify or grant a conflicting role. */
export function classifyPresetRole(
  preset: (typeof tenantRolePresets)[number],
  roles: readonly { id: string; name: string; permissions: readonly string[] }[],
) {
  const named = roles.filter(role => role.name.toLowerCase() === preset.name.toLowerCase());
  if (!named.length) return { kind: "CREATE" } as const;
  if (named.length === 1 && sameRolePermissions(named[0].permissions, preset.permissions)) {
    return { kind: "REUSE", roleId: named[0].id } as const;
  }
  return { kind: "CONFLICT" } as const;
}
