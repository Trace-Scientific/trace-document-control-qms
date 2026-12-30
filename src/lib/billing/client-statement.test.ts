import type { Prisma } from "@prisma/client";
import { describe, expect, it,vi } from "vitest";
import { readClientBillingStatement,statementInput,StatementExportLimitExceeded } from "./client-statement";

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

describe("same-snapshot statement counts",()=>{
  const filter=statementInput.parse({start:"2026-11-30",end:"2026-11-30",page:3});
  const row={currency:"USD",openingCents:"100",closingCents:"200",periodChangeCents:"100",transactionCount:"106"};
  it("counts effective-date movements across currencies without altering balances or page scope",async()=>{
    const query=vi.fn().mockResolvedValueOnce([row,{...row,currency:"EUR",transactionCount:"0"}]).mockResolvedValueOnce([]);
    const statement=await readClientBillingStatement({$queryRaw:query} as unknown as Prisma.TransactionClient,"00000000-0000-4000-8000-000000000001",filter);
    expect(statement).toMatchObject({matchingTransactions:"106",page:3,pageSize:100,hasMore:false,transactions:[]});
    expect(statement.currencyTotals[0]).toEqual({currency:"USD",openingCents:"100",closingCents:"200",periodChangeCents:"100"});
  });
  it("holds an oversized complete export before reading its rows",async()=>{
    const query=vi.fn().mockResolvedValueOnce([{...row,transactionCount:"10001"}]);
    await expect(readClientBillingStatement({$queryRaw:query} as unknown as Prisma.TransactionClient,"00000000-0000-4000-8000-000000000001",{...filter,page:1},"period")).rejects.toThrow(StatementExportLimitExceeded);
    expect(query).toHaveBeenCalledTimes(1);
  });
});
