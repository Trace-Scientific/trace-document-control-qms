import type { Prisma } from "@prisma/client";
import { expect, it, vi } from "vitest";
import { financialCsv } from "@/lib/billing/financial-download";
import type { PlatformAuthorizationContext } from "./authorization";
import { accountingWorklistCsv, accountingWorklistInput, readAccountingWorklist } from "./quickbooks-accounting-worklist";

const connectionId="00000000-0000-4000-8000-000000000001";
const account="00000000-0000-4000-8000-000000000002";
const jobId="00000000-0000-4000-8000-000000000003";
const now=new Date("2026-12-27T00:00:00Z");
const actor:PlatformAuthorizationContext={platformIdentityId:account,platformMembershipId:account,identityStatus:"ACTIVE",membershipStatus:"ACTIVE",grants:["platform.subscription.read"]};
const job={kind:"CUSTOMER_EXPORT" as const,customerAccountId:account,customerCode:"=SYNTHETIC",comparisonId:null,ordinal:null,sourceLabel:null,
  jobId,invoiceId:null,invoiceNumber:null,flags:["CUSTOMER_EXPORT_NEEDS_REVIEW"],state:"FAILED",observedAt:now,dueAt:null,overdue:false};
function tx(rows:unknown[],exists=true) {
  const query=vi.fn().mockResolvedValueOnce(exists?[{id:connectionId}]:[]).mockResolvedValueOnce(rows).mockResolvedValueOnce([{asOf:now}]);
  return {query,client:{$queryRaw:query} as unknown as Prisma.TransactionClient};
}

it("requires platform billing read permission before accessing any accounting data; rejects unknown sandbox scope",async()=>{
  const denied=tx([job]);
  await expect(readAccountingWorklist(denied.client,{...actor,grants:[]},accountingWorklistInput.parse({connectionId}))).rejects.toThrow();
  expect(denied.query).not.toHaveBeenCalled();
  const absent=tx([],false);
  await expect(readAccountingWorklist(absent.client,actor,accountingWorklistInput.parse({connectionId}))).rejects.toThrow("Sandbox accounting scope unavailable");
  expect(absent.query).toHaveBeenCalledTimes(1);
});
it("separates counts from paging and exports all matching rows only",async()=>{
  const rows=Array.from({length:51},(_,n)=>({...job,jobId:jobId+"-"+n}));
  const t=tx(rows);
  const report=await readAccountingWorklist(t.client,actor,accountingWorklistInput.parse({connectionId,page:2}));
  expect(report).toMatchObject({providerVerified:false,total:51,page:2,pageSize:50,customerExportExceptions:51,statementExceptions:0,rows:[{jobId:rows[50].jobId}]});
  const csv=await readAccountingWorklist(tx(rows).client,actor,accountingWorklistInput.parse({connectionId,format:"csv",view:"all"}));
  expect(csv.rows).toHaveLength(51);
  expect(financialCsv(accountingWorklistCsv(csv))).toContain('"\'=SYNTHETIC"');
});
it("rejects oversized results and invalid filters without a silent truncation",async()=>{
  await expect(readAccountingWorklist(tx(Array.from({length:10001},()=>job)).client,actor,accountingWorklistInput.parse({connectionId}))).rejects.toThrow("More than 10,000");
  for(const extra of [{view:"production"},{kind:"payments"},{page:201},{unexpected:true}])
    expect(accountingWorklistInput.safeParse({connectionId,...extra}).success).toBe(false);
});

it("counts and exports invoice exceptions separately with the exact ledger reference",async()=>{
  const invoice={...job,kind:"INVOICE_EXPORT",invoiceId:account,invoiceNumber:"INV-001",flags:["INVOICE_EXPORT_NEEDS_REVIEW"]};
  const report=await readAccountingWorklist(tx([job,invoice]).client,actor,accountingWorklistInput.parse({connectionId}));
  expect(report).toMatchObject({total:2,customerExportExceptions:1,invoiceExportExceptions:1,statementExceptions:0});
  expect(accountingWorklistInput.parse({connectionId,kind:"invoice-exports"}).kind).toBe("invoice-exports");
  expect(financialCsv(accountingWorklistCsv(report))).toContain("INV-001");
});
