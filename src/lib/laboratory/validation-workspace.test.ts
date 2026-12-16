import { describe, expect, it } from "vitest";
import { validationTransitionError } from "./validation-workspace";

describe("validation project readiness", () => {
  it("requires at least one criterion before work can begin", () => {
    expect(validationTransitionError("DRAFT", "IN_PROGRESS", [])).toMatch(/at least one criterion/);
    expect(validationTransitionError("DRAFT", "IN_PROGRESS", [null])).toBeNull();
  });

  it("requires every criterion to have a passing result before completion", () => {
    expect(validationTransitionError("IN_PROGRESS", "COMPLETED", [])).toMatch(/every criterion/);
    expect(validationTransitionError("IN_PROGRESS", "COMPLETED", ["PASS", null])).toMatch(/every criterion/);
    expect(validationTransitionError("IN_PROGRESS", "COMPLETED", ["PASS", "FAIL"])).toMatch(/failed criteria/);
    expect(validationTransitionError("IN_PROGRESS", "COMPLETED", ["PASS", "PASS"])).toBeNull();
  });

  it("allows cancellation during active work and preserves terminal states", () => {
    expect(validationTransitionError("DRAFT", "CANCELLED", [])).toBeNull();
    expect(validationTransitionError("IN_PROGRESS", "CANCELLED", ["FAIL"])).toBeNull();
    expect(validationTransitionError("COMPLETED", "CANCELLED", ["PASS"])).toBeTruthy();
    expect(validationTransitionError("CANCELLED", "IN_PROGRESS", [null])).toBeTruthy();
  });
});
