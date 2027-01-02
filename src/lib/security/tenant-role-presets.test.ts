import { describe, expect, it } from "vitest";
import { classifyPresetRole, roleUsesOnlyOrganizationScope, tenantRolePresets } from "./tenant-role-presets";

describe("tenant role preset preparation", () => {
  const preset = tenantRolePresets.find(item => item.name === "Quality Events Coordinator")!;
  const role = { id: "one", name: preset.name, permissions: [...preset.permissions].reverse() };
  it("creates only when no same-name role exists and reuses an exact unordered match", () => {
    expect(classifyPresetRole(preset, [])).toEqual({ kind: "CREATE" });
    expect(classifyPresetRole(preset, [role])).toEqual({ kind: "REUSE", roleId: "one" });
  });
  it("rejects broader, narrower, case-insensitive and ambiguous collisions", () => {
    expect(classifyPresetRole(preset, [{ ...role, permissions: [...role.permissions, "administration.manage"] }])).toEqual({ kind: "CONFLICT" });
    expect(classifyPresetRole(preset, [{ ...role, name: role.name.toUpperCase(), permissions: ["quality_event.read"] }])).toEqual({ kind: "CONFLICT" });
    expect(classifyPresetRole(preset, [role, { ...role, id: "two" }])).toEqual({ kind: "CONFLICT" });
  });
  it("keeps module presets organization-wide, document presets scoped and sensitive privileges explicit", () => {
    expect(tenantRolePresets.length).toBe(22);
    for (const item of tenantRolePresets) {
      expect(roleUsesOnlyOrganizationScope(item.permissions)).toBe(!item.permissions.some(key => key.startsWith("document.")));
      expect(item.permissions).not.toContain("administration.manage");
      expect(item.permissions).not.toContain("billing.payment.manage");
    }
    expect(preset.permissions).not.toContain("quality_event.status");
  });
});
