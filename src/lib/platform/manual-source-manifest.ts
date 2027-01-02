import { createHash } from "node:crypto";
import { CONTROLLED_USER_MANUAL } from "./controlled-user-manual";
import { CONTROLLED_USER_MANUAL_DRAFTS } from "./controlled-user-manual-drafts";
import { REVIEWED_HELP_BASELINE } from "./reviewed-help-baseline";
import { helpManualCoverage } from "./launch-workflow-guidance";

export function sourceFingerprint(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
}

/** Candidate metadata is independent of database state and cannot publish anything. */
export function getManualSourceManifest() {
  const sections = CONTROLLED_USER_MANUAL_DRAFTS.map(section => ({
    ...section, sha256: sourceFingerprint(section),
    helpTopics: REVIEWED_HELP_BASELINE.filter(article =>
      (helpManualCoverage[article.slug] as readonly string[]).includes(section.sectionCode)
    ).map(article => ({ slug: article.slug, title: article.title })),
  }));
  const helpTopics = REVIEWED_HELP_BASELINE.map(article => ({
    slug: article.slug, title: article.title, sha256: sourceFingerprint(article),
    manualSections: helpManualCoverage[article.slug],
  }));
  return {
    manualCode: CONTROLLED_USER_MANUAL.code,
    sourceState: "CANDIDATE_ONLY" as const,
    sourceDigest: sourceFingerprint({ schemaVersion: 1, manual: CONTROLLED_USER_MANUAL, sections, helpTopics }),
    sections,
    helpTopics,
  };
}

export type ManualSourceManifest = ReturnType<typeof getManualSourceManifest>;
