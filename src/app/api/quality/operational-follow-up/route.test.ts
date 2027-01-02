import { NextRequest } from "next/server";
import { beforeEach,describe,expect,it,vi } from "vitest";
import { GET } from "./route";
const { authenticate,list }=vi.hoisted(()=>({authenticate:vi.fn(),list:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",()=>({authenticateRequest:authenticate,AuthenticationRequiredError:class extends Error{}}));
vi.mock("@/lib/quality/operational-follow-up",()=>({listOperationalFollowUp:list,operationalSources:["EQUIPMENT_SERVICE","EQUIPMENT_HOLD","COMPETENCY_ASSESSMENT","SUPPLIER_QUALIFICATION","MATERIAL_LOT_DISPOSITION","MATERIAL_RECALL_IMPACT"]}));
const context={organizationId:"tenant",userId:"actor",userState:"ACTIVE",grants:[]};
const url="https://qms.example.test/api/quality/operational-follow-up",id="b1234567-1234-4234-8234-123456789012";
beforeEach(()=>{vi.resetAllMocks();authenticate.mockResolvedValue(context);list.mockResolvedValue({rows:[]});});
describe("operational quality query boundary",()=>{
  it("uses the exact source and authenticated scope, returning no-store data",async()=>{
    const response=await GET(new NextRequest(url+"?source=EQUIPMENT_SERVICE&sourceId="+id));
    expect(response.status).toBe(200);expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(list).toHaveBeenCalledWith(context,"EQUIPMENT_SERVICE",id,1);
  });
  it("rejects malformed types, id-only lookup and invalid pages",async()=>{
    for(const query of ["source=OTHER","sourceId="+id,"page=10001","source=EQUIPMENT_HOLD&sourceId=invalid"])
      expect((await GET(new NextRequest(url+"?"+query))).status).toBe(422);
    expect(list).not.toHaveBeenCalled();
  });
});
