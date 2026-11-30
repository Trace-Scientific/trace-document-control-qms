import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const route = readFileSync("src/app/api/evidence-files/route.ts", "utf8");
const picker = readFileSync("src/components/governed-evidence-file-picker.tsx", "utf8");
const workspace = readFileSync("src/components/inventory-lot-workspace.tsx", "utf8");

describe("inventory receipt evidence UI boundary", () => {
  it("requires inventory permissions for reading and uploading evidence", () => {
    expect(route).toContain('if (domain === "inventory") return "inventory.read"');
    expect(route).toContain('if (domain === "inventory") return "inventory.manage"');
    expect(route).toContain("authenticateRequest(request)");
    expect(route).toContain("organizationId: context.organizationId");
  });

  it("limits inventory selections to inventory uploads or existing lot evidence", () => {
    expect(route).toContain('AND "metadata"->>\'evidenceDomain\' = \'INVENTORY\'');
    expect(route).toContain('SELECT "evidenceFileId" AS id FROM "MaterialLot"');
    expect(route).toContain('id: { in: inventoryEvidenceIds.map(row => row.id) }');
    expect(picker).toContain('domain?: EvidenceDomain');
    expect(picker).toContain('file.status === "AVAILABLE"');
  });

  it("submits receipt evidence and clears selection after a successful receipt", () => {
    expect(workspace).toContain('domain="inventory"');
    expect(workspace).toContain('name="evidenceFileId"');
    expect(workspace).toContain('evidenceFileId: field("evidenceFileId") || null');
    expect(workspace).toContain('setReceiptEvidenceRevision(current => current + 1)');
  });
});
