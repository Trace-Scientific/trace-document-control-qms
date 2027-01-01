import { describe, expect, it, vi } from "vitest";
import { getManualSourceManifest, sourceFingerprint } from "@/lib/platform/manual-source-manifest";
import { CONTROLLED_USER_MANUAL } from "@/lib/platform/controlled-user-manual";
import { CONTROLLED_USER_MANUAL_DRAFTS } from "@/lib/platform/controlled-user-manual-drafts";
import { REVIEWED_HELP_BASELINE } from "@/lib/platform/reviewed-help-baseline";
import { launchWorkflowGuidance, helpManualCoverage } from "@/lib/platform/launch-workflow-guidance";
import { ControlledUserManualAssemblyService } from "@/lib/platform/controlled-user-manual-assembly";
import { ReviewedHelpBaselineService } from "@/lib/platform/reviewed-help-baseline-service";
import { db } from "@/lib/db";

vi.mock("@/lib/db", () => ({ db: { $transaction: vi.fn() } }));

describe("candidate documentation source", () => {
  it("covers all ordered manual sections and all uniquely identified Help topics in both directions", () => {
    const manifest = getManualSourceManifest();
    expect(manifest.sourceState).toBe("CANDIDATE_ONLY");
    expect(manifest.sections.map(section => [section.sectionCode, section.title])).toEqual(CONTROLLED_USER_MANUAL.sections);
    expect(manifest.helpTopics).toHaveLength(19);
    expect(new Set(manifest.helpTopics.map(topic => topic.slug)).size).toBe(manifest.helpTopics.length);
    expect(manifest.helpTopics.map(topic => topic.slug).sort()).toEqual(Object.keys(helpManualCoverage).sort());
    expect(manifest.sections.every(section => section.helpTopics.length > 0)).toBe(true);
    for (const section of manifest.sections) {
      const original = CONTROLLED_USER_MANUAL_DRAFTS.find(draft => draft.sectionCode === section.sectionCode)!;
      expect(section.body).toBe(original.body);
      expect(section.sha256).toBe(sourceFingerprint(original));
      for (const topic of section.helpTopics) {
        expect(REVIEWED_HELP_BASELINE.find(article => article.slug === topic.slug)?.body).toContain(launchWorkflowGuidance[section.sectionCode]);
      }
    }
    for (const topic of manifest.helpTopics) {
      expect(topic.sha256).toBe(sourceFingerprint(REVIEWED_HELP_BASELINE.find(article => article.slug === topic.slug)));
    }
  });

  it("is deterministic and sensitive to candidate text, ordering, and help source changes", () => {
    const manifest = getManualSourceManifest();
    expect(manifest).toEqual(getManualSourceManifest());
    expect(manifest.sourceDigest).toMatch(/^[a-f0-9]{64}$/);
    const hash = (sections: unknown, helpTopics: unknown) =>
      sourceFingerprint({ schemaVersion: 1, manual: CONTROLLED_USER_MANUAL, sections, helpTopics });
    expect(hash(manifest.sections, manifest.helpTopics)).toBe(manifest.sourceDigest);
    expect(hash([...manifest.sections].reverse(), manifest.helpTopics)).not.toBe(manifest.sourceDigest);
    expect(hash([{...manifest.sections[0], body:"changed"}, ...manifest.sections.slice(1)], manifest.helpTopics)).not.toBe(manifest.sourceDigest);
    expect(hash(manifest.sections, [{...manifest.helpTopics[0],sha256:"changed"},...manifest.helpTopics.slice(1)])).not.toBe(manifest.sourceDigest);
  });

  it("rejects unauthorized, missing and stale source fingerprints before any database write", async () => {
    const service = new ControlledUserManualAssemblyService();
    const context = { platformIdentityId:"identity", platformMembershipId:"membership", identityStatus:"ACTIVE", membershipStatus:"ACTIVE", grants:["platform.help.manage"] } as const;
    await expect(service.assembleReviewedDraft({...context,grants:[]}, "review", "0.1", getManualSourceManifest().sourceDigest)).rejects.toThrow("Platform access denied");
    await expect(service.assembleReviewedDraft(context,"review","0.1")).rejects.toThrow("Documentation source changed");
    await expect(service.assembleReviewedDraft(context,"review","0.1","0".repeat(64))).rejects.toThrow("Documentation source changed");
    const helpService = new ReviewedHelpBaselineService();
    await expect(helpService.assemble(context, "review", "0".repeat(64))).rejects.toThrow("Documentation source changed");
    await expect(helpService.publish(context, "review", "0".repeat(64))).rejects.toThrow("Documentation source changed");
    expect(helpService.preview(context, "controlled-documents").sha256).toBe(getManualSourceManifest().helpTopics[0].sha256);
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});
