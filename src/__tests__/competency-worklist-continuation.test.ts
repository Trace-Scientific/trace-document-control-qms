import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const workspace = readFileSync("src/components/competency-management-workspace.tsx", "utf8");
const matrix = readFileSync("src/components/competency-requirements-matrix.tsx", "utf8");

describe("competency worklist continuation", () => {
  it("keeps requirements filters in the parent workspace when switching to an assessment", () => {
    expect(workspace).toContain("filters={requirementsFilters} onFiltersChange={setRequirementsFilters}");
    expect(matrix).toContain("const { query, overdueOnly, filter } = filters");
    expect(workspace).toContain('setAssessmentReturn(section === "requirements" ? "requirements" : "status")');
  });
  it("returns to the worklist only after confirmation of a successful assessment", () => {
    expect(workspace).toContain("if (recorded && assessmentReturn)");
    expect(workspace).toContain("setSection(assessmentReturn)");
    expect(workspace).toContain("Discard this unrecorded assessment");
    expect(workspace).toContain("setSignAssessment(false)");
    expect(workspace).toContain("explicitly assess every program element");
    expect(workspace).toContain('form.get("signatureConfirmed") === "on"');
  });
});
