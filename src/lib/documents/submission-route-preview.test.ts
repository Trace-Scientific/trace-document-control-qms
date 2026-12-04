import { describe, expect, it } from "vitest";
import { buildRoutePreview } from "./submission-route-preview";

const people = [{ id: "a", name: "Alex" }, { id: "b", name: "Taylor" }, { id: "c", name: "Casey" }];
const stage = { reviewerUserId: "a", dueAt: "2026-12-11" };
describe("submission route preview", () => {
  it("preserves ordered populated stages and identifies first reviewer", () => {
    const route = buildRoutePreview([stage, { reviewerUserId: "", dueAt: "" }, { reviewerUserId: "c", dueAt: "2026-12-12" }], people, "b", people, false);
    expect(route.reviews.map(r => r.name)).toEqual(["Alex", "Casey"]);
    expect(route.next).toBe("Alex");
  });
  it("requires explicit confirmation for direct approval", () => {
    expect(buildRoutePreview([], people, "b", people, false).next).toBeNull();
    expect(buildRoutePreview([], people, "b", people, true).next).toBe("Taylor");
  });
  it("does not announce a next recipient for incomplete or conflicting routes", () => {
    expect(buildRoutePreview([{ ...stage, dueAt: "" }], people, "b", people, false).next).toBeNull();
    expect(buildRoutePreview([stage, stage], people, "b", people, false).next).toBeNull();
    expect(buildRoutePreview([stage], people, "a", people, false).next).toBeNull();
    expect(buildRoutePreview([stage], people, "missing", people, false).next).toBeNull();
  });
});
