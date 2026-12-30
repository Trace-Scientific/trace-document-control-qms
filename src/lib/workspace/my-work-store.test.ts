import { beforeEach,describe,expect,it,vi } from "vitest";
import type { AuthorizationContext } from "@/lib/security/authorization";
import { listMyWork } from "./my-work-store";
const {query,entitlements,transaction}=vi.hoisted(()=>({query:vi.fn(),entitlements:vi.fn(),transaction:vi.fn()}));
vi.mock("@/lib/db",()=>({db:{$transaction:transaction}}));
vi.mock("@/lib/platform/customer-module-entitlements",()=>({readCustomerModuleEntitlements:entitlements}));
const context:AuthorizationContext={organizationId:"org",userId:"user",userState:"ACTIVE",grants:[]};
const filter={source:"ALL",priority:"ALL",search:"",page:1} as const;
const now=new Date("2026-12-29T20:00:00Z");
beforeEach(()=>{vi.resetAllMocks();transaction.mockImplementation(run=>run({$queryRaw:query}));});
describe("personal work source isolation",()=>{
  it("fails closed for a linked account without an effective training entitlement",async()=>{
    query.mockResolvedValueOnce([{id:"inactive-account"}]);
    entitlements.mockResolvedValueOnce(undefined);
    const data=await listMyWork(context,filter,now);
    expect(data.availableSources).toEqual([]);
    expect(data.total).toBe(0);
    expect(query).toHaveBeenCalledTimes(1);
    expect(entitlements).toHaveBeenCalledWith(expect.anything(),{organizationId:"org"},now,"training");
  });
  it("builds only the currently authorized personal source projections",async()=>{
    query.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([{sourceCounts:{CAPA:0},priorityCounts:{},total:0,matched:0,items:[]}]);
    const data=await listMyWork({...context,grants:[{permission:"quality_event.read",scopeType:"ORGANIZATION",scopeId:null}]},filter,now);
    expect(data.availableSources).toEqual(["CAPA"]);
    const statement=query.mock.calls[2][0];
    expect(statement.text).toContain('"QualityCapaAction"');
    expect(statement.text).not.toContain('"DocumentReviewTask"');
    expect(statement.text).not.toContain('"TrainingAssignment"');
    expect(statement.values).toContain("org");
    expect(statement.values).toContain("user");
  });
});
