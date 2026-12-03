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
  it("opens stock across all locations for the selected lot before applying general stock filters", () => {
    expect(ui).toContain("openStockBalances(lot.id)");
    const exactMatch = ui.indexOf("if (stockLotId) return balance.materialLotId === stockLotId;");
    expect(exactMatch).toBeGreaterThan(-1);
    expect(exactMatch).toBeLessThan(ui.indexOf("const matchesSite"));
  });
});
