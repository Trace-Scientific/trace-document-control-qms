// Only verified permission namespaces are mapped here. Unmapped permissions
// retain their existing role checks until their commercial scope is reviewed.
export function moduleForPermission(permission: string): string | undefined {
  if (["equipment.", "lab_test.", "inventory.", "procurement."].some(prefix => permission.startsWith(prefix))) {
    return "laboratory_operations";
  }
  if (["qa.", "management_review.", "audit.", "accreditation.", "requirement_evidence.", "quality_event."].some(prefix => permission.startsWith(prefix))) {
    return "quality_events";
  }
  if (permission.startsWith("document.")) return "document_control";
  if (permission.startsWith("personnel.")) return "personnel";
  if (permission.startsWith("training.")) return "training";
  if (permission.startsWith("record.")) return "records";
  if (permission.startsWith("report.")) return "reporting_analytics";
  return undefined;
}

export async function filterLicensedPermissions<T>(
  permissions: readonly T[],
  key: (permission: T) => string,
  linked: boolean,
  entitled: (featureKey: string) => Promise<boolean>,
): Promise<T[]> {
  if (!linked) return [...permissions];
  const decisions = new Map<string, boolean>();
  const allowed: T[] = [];
  for (const permission of permissions) {
    const featureKey = moduleForPermission(key(permission));
    if (!featureKey) {
      allowed.push(permission);
      continue;
    }
    if (!decisions.has(featureKey)) decisions.set(featureKey, await entitled(featureKey));
    if (decisions.get(featureKey)) allowed.push(permission);
  }
  return allowed;
}
