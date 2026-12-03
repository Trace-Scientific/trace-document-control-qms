import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
const ui = readFileSync("src/components/inventory-lot-workspace.tsx", "utf8");
describe("stock adjustment UI wiring", () => {
  it("uses the existing transaction endpoint and selected balance location", () => {
    expect(ui).toContain('fetch("/api/inventory/transactions", { method: "POST"');
    expect(ui).toContain("siteId: current.siteId, departmentId: current.departmentId");
    expect(ui).toContain("unitOfMeasure: current.unitOfMeasure");
  });
  it("guards submission and requires a reason", () => {
    expect(ui).toContain("!canManage || saving || loading || loadError || !canRecordStock || !currentStock");
    expect(ui).toContain("quantity <= 0 || !reason");
    expect(ui).toContain('transactionType !== "ADJUSTMENT_IN" && quantity > Number(current.quantityOnHand)');
  });
});
