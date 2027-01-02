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
  it.each(["inventory.read", "inventory.manage","procurement.read","procurement.manage"])("maps %s to laboratory operations", permission => {
    expect(moduleForPermission(permission)).toBe("laboratory_operations");
  });
  it.each(["qa.read", "qa.approve", "management_review.manage", "audit.manage", "accreditation.manage", "requirement_evidence.read", "requirement_evidence.manage", "quality_event.read", "quality_event.manage"])(
    "maps %s to quality events", permission => {
      expect(moduleForPermission(permission)).toBe("quality_events");
    },
  );
  it("evaluates laboratory and quality entitlements independently", async () => {
    const permissions = ["inventory.read", "qa.read", "audit.manage", "equipment.read", "billing.read"];
    const resolve = vi.fn(async (module: string) => module === "quality_events");
    expect(await filterLicensedPermissions(permissions, value => value, true, resolve))
      .toEqual(["qa.read", "audit.manage", "billing.read"]);
    expect(resolve).toHaveBeenCalledTimes(2);
  });
  it.each([
    ["document.read", "document_control"],
    ["personnel.manage", "personnel"],
    ["training.read", "training"],
    ["record.archive", "records"],
    ["report.manage", "reporting_analytics"],
  ])("maps %s to %s", (permission, module) => {
    expect(moduleForPermission(permission)).toBe(module);
  });
  it("keeps administration and billing available without optional modules", async () => {
    const permissions = ["document.read", "personnel.read", "training.manage", "record.read", "report.read", "administration.manage", "billing.read"];
    expect(await filterLicensedPermissions(permissions, value => value, true, async module => module === "document_control"))
      .toEqual(["document.read", "administration.manage", "billing.read"]);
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
