import { describe, expect, it, vi } from "vitest";
import { filterLicensedPermissions, moduleForPermission } from "./module-entitlements";

describe("commercial module permission filtering", () => {
  const grants = [
    { permission: "equipment.read", scopeId: "site-a" },
    { permission: "lab_test.manage", scopeId: "site-b" },
    { permission: "billing.read", scopeId: null },
  ];
  const key = (grant: typeof grants[number]) => grant.permission;
  it("maps verified permission namespaces only", () => {
    expect(moduleForPermission("equipment.read")).toBe("laboratory_operations");
    expect(moduleForPermission("lab_test.manage")).toBe("laboratory_operations");
    expect(moduleForPermission("equipment_other.read")).toBeUndefined();
    expect(moduleForPermission("billing.read")).toBeUndefined();
  });
  it("removes unlicensed grants while preserving billing", async () => {
    const resolve = vi.fn(async () => false);
    expect(await filterLicensedPermissions(grants, key, true, resolve)).toEqual([grants[2]]);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(resolve).toHaveBeenCalledWith("laboratory_operations");
  });
  it("preserves existing grant scopes and never adds grants", async () => {
    const resolve = vi.fn(async () => true);
    expect(await filterLicensedPermissions(grants, key, true, resolve)).toEqual(grants);
    expect(await filterLicensedPermissions([], key, true, resolve)).toEqual([]);
  });
  it("preserves unlinked laboratory access during rollout", async () => {
    const resolve = vi.fn(async () => false);
    expect(await filterLicensedPermissions(grants, key, false, resolve)).toEqual(grants);
    expect(resolve).not.toHaveBeenCalled();
  });
  it("propagates resolver failures instead of granting access", async () => {
    await expect(filterLicensedPermissions(grants, key, true, async () => {
      throw new Error("database unavailable");
    })).rejects.toThrow("database unavailable");
  });
});
