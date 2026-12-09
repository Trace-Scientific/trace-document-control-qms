import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { lockLicenseCapacity, requireLicenseCapacity } from "./license-capacity";

function fixture(full: number | null = 10, limited: number | null = 5, used = 0) {
  const query = vi.fn().mockResolvedValueOnce([{full, limited}]).mockResolvedValueOnce([{used}]);
  return { query, tx: {$queryRaw: query} as unknown as Prisma.TransactionClient };
}

describe("license capacity transitions", () => {
  it("allows a full-user transition below capacity", async () => {
    const {tx,query}=fixture(10,5,9);
    await expect(requireLicenseCapacity(tx,"account","LIMITED","FULL")).resolves.toBeUndefined();
    expect(query).toHaveBeenCalledTimes(2);
  });
  it("rejects a full-user transition at capacity", async () => {
    const {tx}=fixture(10,5,10);
    await expect(requireLicenseCapacity(tx,"account","LIMITED","FULL")).rejects.toThrow();
  });
  it("rejects a limited-user transition at capacity", async () => {
    const {tx}=fixture(10,5,5);
    await expect(requireLicenseCapacity(tx,"account","FULL","LIMITED")).rejects.toThrow();
  });
  it("rejects unknown limited-user capacity", async () => {
    const {tx,query}=fixture(10,null);
    await expect(requireLicenseCapacity(tx,"account","FULL","LIMITED")).rejects.toThrow();
    expect(query).toHaveBeenCalledTimes(1);
  });
  it("does not require a new seat for equivalent or non-billable classification", async () => {
    const {tx,query}=fixture();
    await requireLicenseCapacity(tx,"account",null,"FULL");
    await requireLicenseCapacity(tx,"account","FULL","NON_BILLABLE");
    expect(query).not.toHaveBeenCalled();
  });
  it("treats a transition to unclassified as full-user capacity", async () => {
    const {tx}=fixture(10,5,10);
    await expect(requireLicenseCapacity(tx,"account","NON_BILLABLE",null)).rejects.toThrow();
  });
  it("locks organization before customer account", async () => {
    const {tx,query}=fixture();
    await lockLicenseCapacity(tx,"account");
    expect(query.mock.calls[0][0].join(" ")).toContain("FOR UPDATE OF o");
    expect(query.mock.calls[1][0].join(" ")).toContain('FROM "CustomerAccount"');
  });
});
