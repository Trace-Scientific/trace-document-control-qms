import {describe,expect,it,vi} from "vitest";
import type {Prisma} from "@prisma/client";
import {invoiceActivityCsv,invoiceActivityInput,InvoiceActivityExportLimit,readInvoiceActivity} from "./client-invoice-activity";
import {financialCsv} from "./financial-download";
const account="10000000-0000-4000-8000-000000000001",id="10000000-0000-4000-8000-000000000002";
const date=new Date("2026-12-31T00:00:00Z");
const invoice={id,invoiceNumber:"123",currency:"USD",status:"ISSUED",currentBalanceCents:"1000"} as const;
const event={id:"ISSUE:"+id,invoiceId:id,invoiceNumber:"123",currency:"USD",kind:"INVOICE_ISSUED",effectiveAt:date,recordedAt:date,documentId:null,amountCents:"1000",runningBalanceCents:"1000"} as const;
describe("exact invoice activity",()=>{
  it("rejects caller scope, malformed pages and page-specific export",()=>{
    for(const value of [{page:"0"},{page:"1001"},{page:"01"},{page:"1.5"},{format:"csv",page:"1"},{customerAccountId:account},{invoiceId:id},{format:"pdf"}])
      expect(invoiceActivityInput.safeParse(value).success).toBe(false);
    expect(invoiceActivityInput.parse({page:"2"})).toEqual({page:2});
  });
  it("stops before reading events when the invoice is unavailable",async()=>{
    const query=vi.fn().mockResolvedValueOnce([]);
    expect(await readInvoiceActivity({$queryRaw:query} as unknown as Prisma.TransactionClient,account,id,{})).toBeNull();
    expect(query).toHaveBeenCalledTimes(1);
  });
  it("reads exact counts, balance difference, correct pagination and narrow source scope",async()=>{
    const query=vi.fn().mockResolvedValueOnce([invoice]).mockResolvedValueOnce([{matchingEvents:"51",eventBalanceCents:"900",observedAt:date}]).mockResolvedValueOnce([event]);
    expect(await readInvoiceActivity({$queryRaw:query} as unknown as Prisma.TransactionClient,account,id,{page:2})).toMatchObject({
      invoice,page:2,pageSize:50,matchingEvents:"51",differenceCents:"-100",hasMore:false,events:[event],scope:"page"});
    const sql=query.mock.calls[2][0];
    expect(sql.sql).toContain('i."id"=?::uuid');expect(sql.values).toContain(account);expect(sql.values).toContain(id);
    expect(sql.values.at(-1)).toBe(50);
  });
  it("rejects oversized export before loading rows",async()=>{
    const query=vi.fn().mockResolvedValueOnce([invoice]).mockResolvedValueOnce([{matchingEvents:"10001",eventBalanceCents:"1000",observedAt:date}]);
    await expect(readInvoiceActivity({$queryRaw:query} as unknown as Prisma.TransactionClient,account,id,{format:"csv"})).rejects.toThrow(InvoiceActivityExportLimit);
    expect(query).toHaveBeenCalledTimes(2);
  });
  it("exports complete signed movements without references or identifiers",async()=>{
    const query=vi.fn().mockResolvedValueOnce([invoice]).mockResolvedValueOnce([{matchingEvents:"1",eventBalanceCents:"1000",observedAt:date}]).mockResolvedValueOnce([event]);
    const data=await readInvoiceActivity({$queryRaw:query} as unknown as Prisma.TransactionClient,account,id,{format:"csv"});
    const csv=invoiceActivityCsv(data!);
    expect(csv.metadata).toMatchObject({invoiceId:id,eventCount:1});
    expect(financialCsv(csv.rows)).toContain('"INVOICE_ISSUED","1000","1000"');
    expect(financialCsv(csv.rows)).not.toContain(id);
    expect(()=>invoiceActivityCsv({...data!,scope:"page"})).toThrow();
  });
});
