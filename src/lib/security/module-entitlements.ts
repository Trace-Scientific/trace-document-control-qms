// Only verified permission namespaces are mapped here. Unmapped permissions
// retain their existing role checks until their commercial scope is reviewed.
export function moduleForPermission(permission: string): string | undefined {
  if (permission.startsWith("equipment.") || permission.startsWith("lab_test.")) {
    return "laboratory_operations";
  }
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
