import { NextRequest } from "next/server";
import { beforeEach,describe,expect,it,vi } from "vitest";
import { GET } from "./route";
const { auth,list }=vi.hoisted(()=>({auth:vi.fn(),list:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",()=>({authenticateRequest:auth,AuthenticationRequiredError:class extends Error{}}));
vi.mock("@/lib/reporting/inspection-readiness-store",()=>({listInspectionReadiness:list}));
const context={organizationId:"tenant",userId:"actor"};
const url="https://qms.example.test/api/reporting/inspection-readiness";
beforeEach(()=>{vi.resetAllMocks();auth.mockResolvedValue(context);list.mockResolvedValue({sections:[]});});
describe("inspection readiness route",()=>{
  it("validates fixed categories and bounds, and uses authenticated scope",async()=>{
    for(const query of ["?source=OTHER","?page=2","?source=PT&page=0","?source=PT&page=10001"])expect((await GET(new NextRequest(url+query))).status).toBe(422);
    expect(list).not.toHaveBeenCalled();
    const response=await GET(new NextRequest(url+"?source=PT&page=2"));
    expect(response.status).toBe(200);expect(list).toHaveBeenCalledWith(context,"PT",2);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    list.mockRejectedValue(new Error("Access denied"));expect((await GET(new NextRequest(url))).status).toBe(403);
  });
});
