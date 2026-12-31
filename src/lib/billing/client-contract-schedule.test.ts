import {describe,expect,it,vi} from "vitest";
import type {Prisma} from "@prisma/client";
import {billingSchedule} from "../platform/billing-schedule";
import {customerSchedulePeriods,filterSchedulePeriods,readClientContractSchedule,scheduleCsvRows,schedulePageInput,scheduleFilters} from "./client-contract-schedule";
import type {ClientContractRecord} from "./client-contract-history";
const account="10000000-0000-4000-8000-000000000001",id="10000000-0000-4000-8000-000000000002";
const observedAt=new Date("2026-03-15T12:00:00Z");
const row:ClientContractRecord={id,planName:"=Synthetic plan",planVersion:1,status:"ACTIVE",termState:"CURRENT",startsAt:new Date("2026-01-01T00:00:00Z"),
  endsAt:new Date("2026-05-15T00:00:00Z"),activatedAt:null,cadence:"MONTHLY",currency:"USD",baseAmountCents:54000,includedFullUsers:15,includedLimitedUsers:null,
  includedSites:1,storageAllowanceGb:null,contractedModules:[]};
const periods=billingSchedule({...row,startsAt:row.startsAt.toISOString(),endsAt:row.endsAt!.toISOString()}).periods;
const active={effectiveAt:new Date("2026-02-01T00:00:00Z"),currentRecurringCents:50000,revisedRecurringCents:54000,currency:"USD",cadence:"MONTHLY",activated:true};
const pending={...active,effectiveAt:new Date("2026-04-01T00:00:00Z"),currentRecurringCents:54000,revisedRecurringCents:58000,activated:false};
const invoice={id:"issued-id",invoiceNumber:"123",status:"ISSUED" as const,periodStartsAt:new Date("2026-01-01T00:00:00Z"),periodEndsAt:new Date("2026-02-01T00:00:00Z")};
const overlaps={id:"voided-id",invoiceNumber:"456",status:"VOIDED" as const,periodStartsAt:new Date("2026-02-15T00:00:00Z"),periodEndsAt:new Date("2026-03-15T00:00:00Z")};

describe("customer-visible recorded billing schedule",()=>{
  it("uses existing activated amendment pricing and blocks pending/partial amounts without exposing private blockers",()=>{
    const rows=customerSchedulePeriods(periods,row.cadence,[active,pending],[invoice,overlaps],observedAt);
    expect(rows.map(r=>r.calculatedBaseAmountCents)).toEqual([50000,54000,54000,null,null]);
    expect(rows.map(r=>r.termState)).toEqual(["ENDED","ENDED","CURRENT","FUTURE","FUTURE"]);
    expect(rows[0].issuedInvoices).toMatchObject([{id:"issued-id",coverage:"EXACT"}]);
    expect(rows[1].issuedInvoices).toMatchObject([{id:"voided-id",coverage:"OVERLAPS",status:"VOIDED"}]);
    expect(rows[2].issuedInvoices).toMatchObject([{id:"voided-id",coverage:"OVERLAPS"}]);
    expect(rows[3]).toMatchObject({pricingStatus:"REVIEW_REQUIRED",issuedInvoices:[]});
    expect(JSON.stringify(rows)).not.toMatch(/draft|blockReason|replacementFor|approval reason/);
    expect(filterSchedulePeriods(rows,schedulePageInput.parse({window:"CURRENT_FUTURE",invoices:"WITHOUT_HISTORY",start:"2026-04-01",end:"2026-04-30"}))).toEqual([rows[3]]);
  });
  it("validates the selected account/contract and queries only exact issued invoice references",async()=>{
    const query=vi.fn().mockResolvedValueOnce([{observedAt}]).mockResolvedValueOnce([row]).mockResolvedValueOnce([active,pending]).mockResolvedValueOnce([invoice,overlaps]);
    const result=await readClientContractSchedule({$queryRaw:query} as unknown as Prisma.TransactionClient,account,id,schedulePageInput.parse({invoices:"WITH_HISTORY"}),"export");
    expect(result).toMatchObject({contract:{id},complete:false,total:3,periodCount:5,observedAt:observedAt.toISOString(),hasMore:false});
    const contractSql=query.mock.calls[1][0];
    expect(contractSql.values).toEqual(expect.arrayContaining([account,id]));expect(contractSql.text).toContain("lifecycle.contracted OR EXISTS");
    const invoiceSql=query.mock.calls[3][0].join("");
    expect(invoiceSql).toContain('i."issuedAt" IS NOT NULL');expect(invoiceSql).toContain("i.status IN ('ISSUED','VOIDED')");
    expect(query.mock.calls[3].slice(1,3)).toEqual([account,id]);
    const csv=scheduleCsvRows(result!);
    expect(csv[0]).toContain("Scheduled date (UTC, not due date)");expect(csv[1]).toContain("123 (ISSUED, EXACT)");
    expect(JSON.stringify(csv)).not.toContain("issued-id");
    query.mockReset().mockResolvedValueOnce([{observedAt}]).mockResolvedValueOnce([]);
    expect(await readClientContractSchedule({$queryRaw:query} as unknown as Prisma.TransactionClient,account,id,schedulePageInput.parse({}))).toBeNull();
    expect(query).toHaveBeenCalledTimes(2);
  });
  it("preserves incomplete/open-ended schedule warnings and bounded pages",async()=>{
    const query=vi.fn().mockResolvedValueOnce([{observedAt}]).mockResolvedValueOnce([{...row,endsAt:null}]);
    expect(await readClientContractSchedule({$queryRaw:query} as unknown as Prisma.TransactionClient,account,id,schedulePageInput.parse({}))).toMatchObject({complete:false,rows:[],periodCount:0,total:0});
    expect(query).toHaveBeenCalledTimes(2);
    for(const invalid of [{page:6},{start:"2026-03-02",end:"2026-03-01"},{subscriptionId:id},{invoices:"DRAFT"}])expect(schedulePageInput.safeParse(invalid).success).toBe(false);
    expect(scheduleFilters.safeParse({page:1}).success).toBe(false);
    const long=billingSchedule({...row,startsAt:"2020-01-01T00:00:00Z",endsAt:"2040-01-01T00:00:00Z"});
    expect(long).toMatchObject({complete:false});expect(long.periods.length).toBe(120);
    query.mockReset().mockResolvedValueOnce([{observedAt}]).mockResolvedValueOnce([{...row,startsAt:new Date("2020-01-01"),endsAt:new Date("2040-01-01")}]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    expect(await readClientContractSchedule({$queryRaw:query} as unknown as Prisma.TransactionClient,account,id,schedulePageInput.parse({page:5}))).toMatchObject({total:120,page:5,pageSize:25,hasMore:false,complete:false,rows:expect.arrayContaining([])});
  });
});
