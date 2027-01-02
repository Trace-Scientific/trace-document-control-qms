import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const training = readFileSync("src/components/training-management-workspace.tsx", "utf8");
const evaluators = readFileSync("src/components/competency-evaluator-workspace.tsx", "utf8");

describe("training and evaluator evidence entry", () => {
  it("scopes the completion form to the assignment and clears its selection after a successful save", () => {
    expect(training).toContain("form key={completionAssignmentId} onSubmit={complete}");
    expect(training).toContain("selectCompletionAssignment(assignment.id)");
    expect(training).toContain("actionRegister.data.rows[0]?.id===actionId");
    expect(training).toContain("completionAssignment&&<form key={completionAssignmentId}");
    expect(training).not.toContain("activeAssignments.map");
    expect(training).toMatch(/function selectCompletionAssignment\(assignmentId: string\) \{\s*setCompletionAssignmentId\(assignmentId\);\s*setCompletionEvidenceFileId\(""\);\s*setCompletionEvidencePending\(false\);/);
    expect(training).toContain('if (path === "/api/training/completions") selectCompletionAssignment("");');
  });

  it("prevents training submission while evidence is pending and keeps the demo evidence requirement", () => {
    expect(training).toContain("if (!canManage || busy || completionEvidencePending || !completionAssignment || completionAssignment.id!==completionAssignmentId) return;");
    expect(training).toContain("onAttachmentPendingChange={setCompletionEvidencePending}");
    expect(training).toContain("required={demoCompletionEvidenceRequired}");
    expect(training).toContain("if (demoCompletionEvidenceRequired && !fileId)");
  });

  it("requires an available authorization file and scopes it to the selected evaluator", () => {
    expect(evaluators).toContain('key={evaluatorId} domain="training" required');
    expect(evaluators).toContain('if (operation === "AUTHORIZE" && (authorizationEvidencePending || !form.get("fileId"))) return');
    expect(evaluators).toContain("onAttachmentPendingChange={setAuthorizationEvidencePending}");
    expect(evaluators).toContain("!evaluatorId || !authorizationFileId || authorizationEvidencePending");
  });
});
