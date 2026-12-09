import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const route = readFileSync(new URL("../../app/api/admin/commands/route.ts", import.meta.url), "utf8");
const schema = readFileSync(new URL("../../../prisma/schema.prisma", import.meta.url), "utf8");

describe("full-user capacity source invariants", () => {
  it("counts only valid occupied user statuses", () => {
    const statuses = schema.match(/enum UserStatus\s*\{([^}]+)\}/)?.[1].trim().split(/\s+/);
    expect(statuses).toEqual(expect.arrayContaining(["ACTIVE", "PENDING", "LOCKED", "INACTIVE"]));
    expect(route).toContain(`"status" IN ('ACTIVE','PENDING','LOCKED')`);
    expect(route).toContain(`COALESCE("commercialLicenseClass",'FULL')='FULL'`);
  });

  it("locks the tenant and checks capacity before creating the user", () => {
    const lock = route.indexOf('FROM "Organization" WHERE "id"=');
    const guard = route.indexOf("if (usage.used >= limits[0].allowance)");
    const create = route.indexOf("await tx.user.create");
    expect(lock).toBeGreaterThan(-1);
    expect(guard).toBeGreaterThan(lock);
    expect(create).toBeGreaterThan(guard);
    expect(route).toContain("FOR UPDATE OF s");
  });

  it("fails closed for missing contracted capacity", () => {
    expect(route).toContain("limits.length !== 1 || limits[0].allowance === null");
    expect(route).toContain("Licensed user capacity unavailable");
    expect(route).toContain("Licensed full-user capacity reached");
  });
});
