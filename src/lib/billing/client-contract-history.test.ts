import {describe,it,expect,vi} from "vitest";
import type {Prisma} from "@prisma/client";
import {contractHistoryFilters,contractHistoryInput,contractHistoryCsvRows,readClientContractHistory,readClientInvoiceContract,type ClientContractRecord} from "./client-contract-history";
const id="10000000-0000-4000-8000-000000000001",account="10000000-0000-4000-8000-000000000002",observed=new Date("2026-12-31T07:30:00Z");
const row:ClientContractRecord={id,planName:"=Synthetic plan",planVersion:2,status:"CANCELLED",termState:"ENDED",startsAt:new Date("2026-01-01T00:00:00Z"),
  endsAt:new Date("2027-01-01T00:00:00Z"),activatedAt:null,cadence:"MONTHLY",currency:"USD",baseAmountCents:50000,includedFullUsers:10,
  includedLimitedUsers:0,includedSites:1,storageAllowanceGb:null,contractedModules:[{key:"quality",name:"Quality"}]};
describe("customer contract history",()=>{
  it("shares the exact customer, activation visibility and bounded date/status scope across count and stable page",async()=>{
    const query=vi.fn().mockResolvedValueOnce([{observedAt:observed}]).mockResolvedValueOnce([{total:80}]).mockResolvedValueOnce([row]);
    const data=await readClientContractHistory({$queryRaw:query} as unknown as Prisma.TransactionClient,account,
      contractHistoryInput.parse({status:"CANCELLED",start:"2026-01-01",end:"2026-12-31",page:2}));
    expect(data).toMatchObject({rows:[row],total:80,page:2,pageSize:25,hasMore:true,observedAt:observed.toISOString()});
    for(const index of [1,2]){
      const statement=query.mock.calls[index][0];
      expect(statement.text).toContain('"SubscriptionChange"');expect(statement.text).toContain("lifecycle.contracted OR EXISTS");
      expect(statement.text).toContain('i."issuedAt" IS NOT NULL');expect(statement.text).toContain("s.status IN ('ACTIVE','SUSPENDED','EXPIRED')");
      expect(statement.values).toEqual(expect.arrayContaining([account,"CANCELLED","2026-01-01","2026-12-31"]));
      expect(statement.text).not.toMatch(/contractTermsNote|commercialProposalId|actorIdentityId|c\.reason|c\.metadata/);
    }
    expect(query.mock.calls[2][0].text).toContain('ORDER BY s."startsAt" DESC,s.id');
    expect(query.mock.calls[2][0].values.slice(-2)).toEqual([25,25]);
  });
  it("does not accept drafts, foreign scope or invalid dates; CSV is explicit last-recorded terms",()=>{
    for(const invalid of [{status:"PENDING"},{organizationId:id},{customerAccountId:account},{start:"2026-02-29"},{start:"2026-12-31",end:"2026-01-01"},{page:10001}])
      expect(contractHistoryInput.safeParse(invalid).success).toBe(false);
    expect(contractHistoryFilters.safeParse({page:1}).success).toBe(false);
    const [header,data]=contractHistoryCsvRows([row],observed.toISOString());
    expect(header).toContain("Last recorded base amount (cents)");expect(data).toContain(50000);
    expect(data).toContain("quality");expect(data).toContain(observed.toISOString());expect(data).toContain(null);
  });
  it("resolves only the linked issued invoice and exact authorized historical contract",async()=>{
    const invoiceId="10000000-0000-4000-8000-000000000003";
    const query=vi.fn().mockResolvedValueOnce([{subscriptionId:id,observedAt:observed}]).mockResolvedValueOnce([row]);
    const tx={$queryRaw:query} as unknown as Prisma.TransactionClient;
    expect(await readClientInvoiceContract(tx,account,invoiceId)).toEqual(row);
    expect(query.mock.calls[0][0].values).toEqual([invoiceId,account]);
    expect(query.mock.calls[0][0].text).toContain("i.status IN ('ISSUED','VOIDED')");
    expect(query.mock.calls[1][0].values).toEqual(expect.arrayContaining([account,id,observed]));
    expect(query.mock.calls[1][0].text).toContain("lifecycle.contracted OR EXISTS");
    query.mockReset().mockResolvedValueOnce([]);expect(await readClientInvoiceContract(tx,account,invoiceId)).toBeNull();expect(query).toHaveBeenCalledTimes(1);
    query.mockReset().mockResolvedValueOnce([{subscriptionId:null,observedAt:observed}]);expect(await readClientInvoiceContract(tx,account,invoiceId)).toBeNull();expect(query).toHaveBeenCalledTimes(1);
    query.mockReset().mockResolvedValueOnce([{subscriptionId:id,observedAt:observed}]).mockResolvedValueOnce([]);
    expect(await readClientInvoiceContract(tx,account,invoiceId)).toBeNull();expect(query).toHaveBeenCalledTimes(2);
  });
});
