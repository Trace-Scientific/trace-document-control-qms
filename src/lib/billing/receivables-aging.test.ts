import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Guard the SQL predicates used by both reporting surfaces. Database-level
// reconciliation with issued invoices, payments and credits is a separate test.
describe("receivables aging SQL boundaries", () => {
  const sources = [
    ["platform", readFileSync(new URL("../platform/subscriptions.ts", import.meta.url), "utf8")],
    ["customer", readFileSync(new URL("./client-overview.ts", import.meta.url), "utf8")],
  ] as const;
  it.each(sources)("%s includes all six disjoint aging buckets", (_name, source) => {
    for (const predicate of [
      "days<=0",
      "days BETWEEN 1 AND 30",
      "days BETWEEN 31 AND 60",
      "days BETWEEN 61 AND 90",
      "days BETWEEN 91 AND 120",
      "days>120",
    ]) {
      expect(source).toContain("SUM(remaining) FILTER (WHERE " + predicate + ")");
    }
    expect(source).not.toContain("SUM(remaining) FILTER (WHERE days=0)");
  });
});
