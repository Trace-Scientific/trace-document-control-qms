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

  it("uses the Inventory evidence policy and only offers available files for selection", () => {
    expect(route).toContain('domain === "inventory" ? await listInventoryEvidence(context)');
    expect(picker).toContain('domain?: EvidenceDomain');
    expect(picker).toContain('file.status === "AVAILABLE"');
  });

  it("submits receipt evidence and clears selection after a successful receipt", () => {
    expect(workspace).toContain('domain="inventory"');
    expect(workspace).toContain('name="evidenceFileId"');
    expect(workspace).toContain('evidenceFileId: field("evidenceFileId") || null');
    expect(workspace).toContain('setReceiptEvidenceRevision(current => current + 1)');
  });

  it("waits for the requested upload and keeps evidence optional when the user continues without it", () => {
    expect(workspace).toContain("onAttachmentPendingChange={setReceiptEvidencePending}");
    expect(workspace).toContain("Boolean(unconfirmedReceipt) || receiptEvidencePending}>Record receipt");
    expect(workspace).toContain("const hasReceiptDetails = receiptEvidencePending ||");
    expect(picker).toContain("onAttachmentPendingChange(true)");
    expect(picker).toContain('const selection = attachNewUpload ? uploadedAvailableFile?.id ?? "" : selected');
    expect(picker).toContain("const attachmentPending = attachNewUpload && !uploadedAvailableFile");
    expect(picker).toContain("Continue without this upload");
  });

  it("resets every lot filter after a successful receipt and from the register", () => {
    expect(workspace).toMatch(/function clearLotFilters\(\)\s*\{\s*setLotFilters\(defaultLotFilters\);\s*setPage\(1\);/);
    expect(workspace).toMatch(/setView\("lots"\);\s*clearLotFilters\(\);\s*if \(typeof body\?\.data\?\.id/);
    expect(workspace).toContain('onClick={clearLotFilters}>Clear lot filters');
  });

  it("opens the exact lot returned by a successful receipt", () => {
    expect(workspace).toContain("setReceivedReceipt({ lotId: body.data.id, lotNumber: body.data.lotNumber });");
    expect(workspace).toContain("onClick={() => openReceivedLot(receivedReceipt.lotId)}>View received lot");
    expect(workspace).toContain("setLotFilters({ ...defaultLotFilters, exactLotId: lotId });");
  });

  it("opens the saved receipt's existing label panel on explicit request", () => {
    expect(workspace).toContain('onClick={event => openReceivedLot(receivedReceipt.lotId, event.currentTarget)}>Open lot label');
    expect(workspace).toContain('openLotRecord(lotId, "label", labelTrigger)');
  });

  it("opens disposition for the saved receipt only when it has review options", () => {
    expect(workspace).toMatch(/receivedLot && receiptDispositionOptions\(receivedLot\.status, receivedLot\.expirationDate, today\)\.length > 0[\s\S]*?openDisposition\(receivedReceipt\.lotId, event\.currentTarget\);\s*\}\}>Review received lot/);
    expect(workspace).toContain('onClick={event => openDisposition(lot.id, event.currentTarget)}>Review lot');
  });

  it("submits the optional receipt barcode without submitting the form on a scanner's Enter suffix", () => {
    expect(workspace).toContain('barcodeValue: field("receiptBarcode") || null');
    expect(workspace).toMatch(/name="receiptBarcode"[^>]+onKeyDown=\{event => \{ if \(event\.key === "Enter"\) event\.preventDefault\(\); \}\}/);
  });

  it("checks a failed receipt by its submitted material and lot number before allowing another submission", () => {
    expect(workspace).toContain('if (!material && response.status >= 500)');
    expect(workspace).toContain('if (kind === "receipt" && (locationUnavailable || unconfirmedReceipt || receiptEvidencePending)) return');
    expect(workspace).toContain('lot.materialId === materialId && lot.lotNumber === lotNumber');
    expect(workspace).toContain('openReceivedLot(match.id)');
  });
});
