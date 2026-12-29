import { describe, expect, it, vi } from "vitest";
import { AudienceDistributionService, AudienceDistributionValidationError,
  buildDistributionPreview, distributionRequestDigest, normalizeDistributionCommand,
  type AudienceDistributionStore, type DistributionSnapshot, type ScopedDistributionCommand } from "./audience-distribution";
import type { AuthorizationContext } from "../security/authorization";

const context: AuthorizationContext = { organizationId: "org", userId: "coordinator", userState: "ACTIVE",
  grants: [{ permission: "document.distribute", scopeType: "ORGANIZATION", scopeId: null }] };
const command = normalizeDistributionCommand<ScopedDistributionCommand>({ organizationId: "org", actorUserId: "coordinator",
  versionId: "version", dueAt: new Date("2027-01-10T17:00:00Z"),
  audiences: [{ type: "SITE", id: "site" }, { type: "ROLE", id: "role" }] });
const snapshot: DistributionSnapshot = {
  document: { versionId: "version", documentNumber: "SOP-001", title: "Synthetic SOP", revisionLabel: "1.0" },
  contentHash: "a".repeat(64), existingUserIds: ["u2", "outside"],
  groups: [
    { type: "SITE", id: "site", name: "Main site", userIds: ["u3", "u1", "u1"] },
    { type: "ROLE", id: "role", name: "Technical staff", userIds: ["u2", "u1"] },
  ],
};

describe("multi-audience acknowledgment preview", () => {
  it("deduplicates overlap and skips every pre-existing assignment without exposing recipient IDs", () => {
    const result = buildDistributionPreview(command, snapshot);
    expect(result.preview).toMatchObject({ uniqueRecipients: 3, overlappingMemberships: 1, skippedExisting: 1, newAssignments: 2 });
    expect(result.recipientUserIds).toEqual(["u1", "u2", "u3"]);
    expect(result.newRecipientUserIds).toEqual(["u1", "u3"]);
    expect(result.preview).not.toHaveProperty("recipientUserIds");
    expect(result.preview.audiences.map(a => a.type)).toEqual(["ROLE", "SITE"]);
  });
  it("uses stable evidence despite group ordering and detects membership, existing evidence, actor and deadline changes", () => {
    const digest = buildDistributionPreview(command, snapshot).preview.previewDigest;
    expect(buildDistributionPreview(command, { ...snapshot, groups: [...snapshot.groups].reverse().map(g => ({ ...g, userIds: [...g.userIds].reverse() })) }).preview.previewDigest).toBe(digest);
    const changed = { ...snapshot, groups: snapshot.groups.map(g => g.type === "SITE" ? { ...g, userIds: ["u1", "u4"] } : g) };
    expect(buildDistributionPreview(command, changed).preview.previewDigest).not.toBe(digest);
    expect(buildDistributionPreview(command, { ...snapshot, existingUserIds: ["u1", "u2"] }).preview.previewDigest).not.toBe(digest);
    expect(buildDistributionPreview({ ...command, actorUserId: "another" }, snapshot).preview.previewDigest).not.toBe(digest);
    expect(buildDistributionPreview({ ...command, dueAt: new Date("2027-01-11") }, snapshot).preview.previewDigest).not.toBe(digest);
  });
  it("rejects duplicate, nonexistent, empty and oversized audience selections", () => {
    expect(() => normalizeDistributionCommand({ ...command, audiences: [...command.audiences, command.audiences[0]] })).toThrow(AudienceDistributionValidationError);
    expect(() => buildDistributionPreview(command, { ...snapshot, groups: [snapshot.groups[0]] })).toThrow(AudienceDistributionValidationError);
    expect(() => buildDistributionPreview(command, { ...snapshot, groups: snapshot.groups.map(g => ({ ...g, userIds: [] })) })).toThrow(AudienceDistributionValidationError);
    expect(() => buildDistributionPreview(command, { ...snapshot, groups: snapshot.groups.map(g => ({ ...g, userIds: Array.from({ length: 2001 }, (_, i) => `user-${i}`) })) })).toThrow("2000 distinct recipients");
  });
  it("reports zero new assignments when every unique recipient already has evidence", () => {
    expect(buildDistributionPreview(command, { ...snapshot, existingUserIds: ["u1", "u2", "u3"] }).preview).toMatchObject({ skippedExisting: 3, newAssignments: 0 });
  });
  it("binds receipt recovery to the original normalized request independently of retry time", () => {
    const previewDigest = buildDistributionPreview(command, snapshot).preview.previewDigest;
    const confirmation = { ...command, previewDigest, submissionId: "submission", assignedAt: new Date("2027-01-01") };
    expect(distributionRequestDigest({ ...confirmation, assignedAt: new Date("2027-02-01") })).toBe(distributionRequestDigest(confirmation));
    expect(distributionRequestDigest({ ...confirmation, actorUserId: "different" })).not.toBe(distributionRequestDigest(confirmation));
  });
});

describe("audience distribution authorization", () => {
  function fixture() {
    const preview = buildDistributionPreview(command, snapshot).preview;
    const store: AudienceDistributionStore = {
      listOptions: vi.fn(async () => ({ documents: [], audiences: [], recentReceipts: [] })),
      preview: vi.fn(async () => preview),
      assign: vi.fn(async (input) => ({ submissionId: input.submissionId, assignedAt: input.assignedAt.toISOString(), document: snapshot.document,
        dueAt: input.dueAt.toISOString(), audiences: preview.audiences, replayed: false, created: 2, skippedExisting: 1 })),
    };
    return { store, preview };
  }
  it("checks tenant and organization-wide distribution permission before reading or writing", async () => {
    const { store, preview } = fixture();
    const service = new AudienceDistributionService(store);
    expect(() => service.listOptions({ ...context, grants: [] })).toThrow("Access denied");
    await expect(service.preview(context, { ...command, organizationId: "other" })).rejects.toThrow("Access denied");
    await expect(service.assign({ ...context, grants: [{ permission: "document.distribute", scopeType: "SITE", scopeId: "site" }] },
      { ...command, previewDigest: preview.previewDigest, submissionId: "submission" })).rejects.toThrow("Access denied");
    expect(store.listOptions).not.toHaveBeenCalled();
    expect(store.preview).not.toHaveBeenCalled();
    expect(store.assign).not.toHaveBeenCalled();
  });
  it("binds actor from authenticated context and validates preview deadlines", async () => {
    const { store, preview } = fixture();
    const service = new AudienceDistributionService(store, () => new Date("2027-01-01"));
    await expect(service.preview(context, { ...command, dueAt: new Date("2026-12-31") })).rejects.toThrow("future");
    await service.preview(context, { ...command, actorUserId: "forged" } as ScopedDistributionCommand);
    expect(store.preview).toHaveBeenCalledWith(expect.objectContaining({ actorUserId: "coordinator" }));
    await service.assign(context, { ...command, previewDigest: preview.previewDigest, submissionId: "SUBMISSION" });
    expect(store.assign).toHaveBeenCalledWith(expect.objectContaining({ actorUserId: "coordinator", submissionId: "submission" }));
  });
});
