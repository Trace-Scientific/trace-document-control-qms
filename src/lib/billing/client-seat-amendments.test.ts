import { describe,expect,it,vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { amendmentFilters,amendmentPageInput,amendmentCsvRows,readClientSeatAmendments } from "./client-seat-amendments";
const id="11111111-1111-4111-8111-111111111111";
const observedAt=new Date("2026-12-31T10:00:00Z");
const contract="22222222-2222-4222-8222-222222222222";
const row={id:"amendment",subscriptionId:contract,currentAllowance:10,requestedAllowance:12,currentRecurringCents:50000,revisedRecurringCents:55000,currency:"USD",cadence:"MONTHLY",effectiveAt:new Date("2026-12-01T00:00:00Z"),activatedAt:null,cancelledAt:null};
describe("client seat amendments",()=>{
  it("reports exact full-history counts separately from the filtered page",async()=>{
    const query=vi.fn().mockResolvedValueOnce([{total:120,pending:2,activated:100,cancelled:18,observedAt}]).mockResolvedValueOnce([row]);
    const result=await readClientSeatAmendments({$queryRaw:query} as unknown as Prisma.TransactionClient,id,amendmentPageInput.parse({status:"ACTIVATED",subscriptionId:contract,page:2}));
    expect(result).toMatchObject({total:100,summary:{total:120,pending:2},page:2,hasMore:true,filters:{status:"ACTIVATED",subscriptionId:contract,start:null,end:null}});
    expect(query.mock.calls[1][0].values).toContain(id);
    for(const i of [0,1])expect(query.mock.calls[i][0].values).toContain(contract);
    expect(result.observedAt).toBe(observedAt.toISOString());
    expect(query.mock.calls[1][0].values).toContain(50);
    expect(query.mock.calls[1][0].sql).toContain('x."amendmentId" IS NOT NULL');
  });
  it("exports customer-safe fields and validates filter scopes",()=>{
    expect(amendmentCsvRows([row],observedAt.toISOString(),contract)[1]).toContain("Awaiting activation");
    expect(JSON.stringify(amendmentCsvRows([row],observedAt.toISOString(),contract))).not.toContain('"amendment"');
    expect(amendmentCsvRows([row],observedAt.toISOString(),contract)[1]).toContain(contract);
    expect(amendmentFilters.safeParse({subscriptionId:"bad"}).success).toBe(false);
    expect(amendmentPageInput.safeParse({page:0}).success).toBe(false);
    expect(amendmentFilters.safeParse({start:"2026-12-01",end:"2026-11-01"}).success).toBe(false);
    expect(amendmentFilters.safeParse({customerAccountId:id}).success).toBe(false);
  });
});
