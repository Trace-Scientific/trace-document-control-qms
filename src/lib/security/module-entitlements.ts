// Only verified permission namespaces are mapped here. Unmapped permissions
// retain their existing role checks until their commercial scope is reviewed.
export function moduleForPermission(permission: string): string | undefined {
  if (["equipment.", "lab_test.", "inventory."].some(prefix => permission.startsWith(prefix))) {
    return "laboratory_operations";
  }
  if (["qa.", "management_review.", "audit.", "accreditation.", "quality_event."].some(prefix => permission.startsWith(prefix))) {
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
  entitled: (module: string) => Promise<boolean>,
): Promise<T[]> {
  if (!linked) return [...permissions];
  const decisions = new Map<string, boolean>();
  const allowed: T[] = [];
  for (const permission of permissions) {
    const module = moduleForPermission(key(permission));
    if (!module) {
      allowed.push(permission);
      continue;
    }
    if (!decisions.has(module)) decisions.set(module, await entitled(module));
    if (decisions.get(module)) allowed.push(permission);
  }
  return allowed;
}
