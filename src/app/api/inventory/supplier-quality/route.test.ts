import { NextRequest } from "next/server";
import { beforeEach,describe,expect,it,vi } from "vitest";
import { GET,POST } from "./route";
import type { AuthorizationContext } from "@/lib/security/authorization";
const { authenticate,list,record,register }=vi.hoisted(()=>({authenticate:vi.fn(),list:vi.fn(),record:vi.fn(),register:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",()=>({authenticateRequest:authenticate,AuthenticationRequiredError:class extends Error{}}));
vi.mock("@/lib/inventory/supplier-quality",()=>({listSupplierQuality:list,recordSupplierQualification:record,SupplierQualificationError:class extends Error{}}));
vi.mock("@/lib/inventory/procurement",()=>({ProcurementService:class{createSupplier=register;}}));
const origin="https://qms.example.test",endpoint=origin+"/api/inventory/supplier-quality";
const id="b1234567-1234-4234-8234-123456789012";
const context:AuthorizationContext={organizationId:"tenant",userId:"actor",userState:"ACTIVE",grants:["procurement.read","procurement.manage"].map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))};
const command={operation:"ASSESS",supplierId:id,expectedRevision:0,disposition:"CONDITIONAL",evidence:"Supplier deficiency",reviewDueOn:"2027-01-01"};
const request=(body:unknown,requestOrigin=origin)=>new NextRequest(endpoint,{method:"POST",headers:{origin:requestOrigin,"content-type":"application/json"},body:JSON.stringify(body)});
beforeEach(()=>{vi.resetAllMocks();vi.stubEnv("QMS_PUBLIC_ORIGIN",origin);authenticate.mockResolvedValue(context);list.mockResolvedValue({suppliers:[]});record.mockResolvedValue({id,revision:1});});
describe("supplier qualification HTTP boundary",()=>{
  it("uses session-derived scope and returns private receipts",async()=>{
    const response=await POST(request(command));expect(response.status).toBe(201);expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(record).toHaveBeenCalledWith(context,command);
    expect((await GET(new NextRequest(endpoint+"?supplierId="+id))).status).toBe(200);
    expect(list).toHaveBeenCalledWith(context,"",id,1);
  });
  it("rejects invalid origin, injected scope, invalid date and missing procurement access",async()=>{
    expect((await POST(request(command,"https://foreign.invalid"))).status).toBe(403);
    expect((await POST(request({...command,organizationId:"foreign"}))).status).toBe(422);
    expect((await POST(request({...command,reviewDueOn:"2027-02-30"}))).status).toBe(422);
    authenticate.mockResolvedValue({...context,grants:[]});
    expect((await POST(request(command))).status).toBe(403);
    expect(record).not.toHaveBeenCalled();
  });
});
