import {NextRequest} from "next/server";
import {beforeEach,expect,it,vi} from "vitest";
import {GET} from "./route";
import {ClientBillingAccessDenied} from "@/lib/billing/client-authorization";
const mocks=vi.hoisted(()=>({scope:vi.fn(),read:vi.fn()}));
vi.mock("@/lib/billing/client-authorization",async original=>({...await original<typeof import("@/lib/billing/client-authorization")>(),withClientBillingScope:mocks.scope}));
vi.mock("@/lib/billing/client-invoice-activity",async original=>({...await original<typeof import("@/lib/billing/client-invoice-activity")>(),readInvoiceActivity:mocks.read}));
const id="10000000-0000-4000-8000-000000000001",scope={customerAccountId:"account",organizationId:"org",userId:"user"},tx={};
const req=(query="",invoiceId=id)=>GET(new NextRequest("https://qms.example.test/api/billing/invoices/"+invoiceId+"/activity"+query),{params:Promise.resolve({invoiceId})});
beforeEach(()=>{vi.resetAllMocks();mocks.scope.mockImplementation(async(_req,_permission,read)=>read(tx,scope));mocks.read.mockResolvedValue({invoice:{id},events:[]});});
it("only loads the correct server-authorized account and exact invoice, no-store",async()=>{
 const result=await req("?page=2");expect(result.status).toBe(200);expect(result.headers.get("cache-control")).toBe("private, no-store");
 expect(mocks.scope.mock.calls[0][1]).toBe("billing.read");expect(mocks.read).toHaveBeenCalledWith(tx,scope.customerAccountId,id,{page:2});
});
it("rejects malformed and duplicate filters before reading, and fails closed",async()=>{
 for(const query of ["?page=1&page=2","?page=1001","?format=csv&page=1","?customerAccountId=other"])
   expect((await req(query)).status).toBe(400);
 expect((await req("","malformed")).status).toBe(400);expect(mocks.scope).not.toHaveBeenCalled();
 mocks.read.mockResolvedValue(null);expect((await req()).status).toBe(404);
 mocks.scope.mockRejectedValue(new ClientBillingAccessDenied());expect((await req()).status).toBe(403);
});
