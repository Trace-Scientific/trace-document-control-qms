import { describe, expect, it } from "vitest";
import { taxRevisionInput } from "./quickbooks-tax-revisions";
const connectionId = "20000000-0000-4000-8000-000000000001";
const base = { connectionId, expectedRevision: null, expectedTaxCodeId: null, reason: "Synthetic evidence", confirmed: true };
describe("sandbox tax revision input", () => {
  it("requires explicit confirmation, a reason and optimistic revision", () => {
    const valid = { ...base, treatment: "TAX_REVIEW_REQUIRED", code: null };
    expect(taxRevisionInput.safeParse(valid).success).toBe(true);
    for (const invalid of [
      { ...valid, confirmed: false }, { ...valid, reason: " " }, { ...valid, expectedRevision: undefined },
      { ...valid, expectedRevision: -1 }, { ...valid, expectedTaxCodeId: "2" }, { ...valid, environment: "PRODUCTION" },
    ]) expect(taxRevisionInput.safeParse(invalid).success).toBe(false);
  });
  it("requires a verified code shape for non-taxable and no retained code for review hold", () => {
    const code = { id: "33", name: "Synthetic code" };
    const valid = { ...base, treatment: "NON_TAXABLE_CONFIRMED", code };
    expect(taxRevisionInput.safeParse(valid).success).toBe(true);
    expect(taxRevisionInput.safeParse({ ...valid, code: null }).success).toBe(false);
    expect(taxRevisionInput.safeParse({ ...valid, treatment: "TAX_REVIEW_REQUIRED" }).success).toBe(false);
    expect(taxRevisionInput.safeParse({ ...valid, code: { ...code, id: "invalid" } }).success).toBe(false);
  });
});
