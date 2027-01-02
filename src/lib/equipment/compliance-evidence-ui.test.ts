import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const workspace = readFileSync("src/components/equipment-compliance-evidence-workspace.tsx", "utf8");
const picker = readFileSync("src/components/governed-evidence-file-picker.tsx", "utf8");

describe("calibration and maintenance evidence entry", () => {
  it("requires equipment evidence and waits for the opted-in upload to become available", () => {
    expect(workspace).toContain('name="equipmentComplianceEvidenceFileId" required');
    expect(workspace).toContain("onSelectionChange={setEvidenceFileId} onAttachmentPendingChange={setEvidencePending}");
    expect(workspace).toContain("if(!selectedItem||!selection.canManage||!evidenceFileId||evidencePending||busy||inFlight.current)return;");
    expect(workspace).toContain("!evidenceFileId||evidencePending}>Record governed evidence");
    expect(picker).toContain('if (attachNewUpload) onSelectionChange?.(selection);');
    expect(picker).toContain('required ? "Clear this upload selection" : "Continue without this upload"');
  });

  it("resets the evidence control only after a confirmed save and scopes it to the selected equipment and event type", () => {
    expect(workspace).toMatch(/setMessage\(`\$\{label\} evidence recorded\.\`\);\s*setSummary\(""\);\s*setEvidenceFileId\(""\);\s*setEvidenceRevision\(revision => revision \+ 1\);/);
    expect(workspace).toContain('key={`${selected}:${eventType}:${evidenceRevision}`}');
  });
});
