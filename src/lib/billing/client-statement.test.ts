import { describe, expect, it } from "vitest";
import { statementInput } from "./client-statement";

describe("client billing statement date boundaries", () => {
  it("accepts a single UTC calendar day", () => {
    expect(statementInput.parse({start:"2026-11-30",end:"2026-11-30"})).toEqual({start:"2026-11-30",end:"2026-11-30",page:1});
  });
  it("accepts a bounded leap-day statement", () => {
    expect(statementInput.safeParse({start:"2024-02-29",end:"2024-03-01"}).success).toBe(true);
  });
  it.each([
    {start:"2026-02-30",end:"2026-03-01"},
    {start:"2026-12-02",end:"2026-12-01"},
    {start:"2024-01-01",end:"2025-01-02"},
    {start:"2026-11-30",end:"2026-11-30",page:101},
    {start:"2026-11-30",end:"2026-11-30",customerAccountId:"other"},
  ])("rejects invalid date ranges or unrecognized client filters: %o", value => {
    expect(statementInput.safeParse(value).success).toBe(false);
  });
});
