import { NextRequest } from "next/server";
import { beforeEach,describe,expect,it,vi } from "vitest";
import { GET,POST } from "./route";
import type { AuthorizationContext } from "@/lib/security/authorization";
const { authenticate,list,record,register,assign }=vi.hoisted(()=>({authenticate:vi.fn(),list:vi.fn(),record:vi.fn(),register:vi.fn(),assign:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",()=>({authenticateRequest:authenticate,AuthenticationRequiredError:class extends Error{}}));
vi.mock("@/lib/inventory/supplier-quality",()=>({listSupplierQuality:list,recordSupplierQualification:record,SupplierQualificationError:class extends Error{}}));
vi.mock("@/lib/inventory/supplier-qualification-assignment",async importOriginal=>({
  ...await importOriginal<typeof import("@/lib/inventory/supplier-qualification-assignment")>(),reviseSupplierAssignment:assign,
}));
vi.mock("@/lib/inventory/procurement",()=>({ProcurementService:class{createSupplier=register;}}));
const origin="https://qms.example.test",endpoint=origin+"/api/inventory/supplier-quality";
const id="b1234567-1234-4234-8234-123456789012";
const context:AuthorizationContext={organizationId:"tenant",userId:"actor",userState:"ACTIVE",grants:["procurement.read","procurement.manage"].map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))};
const command={operation:"ASSESS",supplierId:id,expectedRevision:0,disposition:"CONDITIONAL",evidence:"Supplier deficiency",reviewDueOn:"2027-01-01"};
const request=(body:unknown,requestOrigin=origin)=>new NextRequest(endpoint,{method:"POST",headers:{origin:requestOrigin,"content-type":"application/json"},body:JSON.stringify(body)});
beforeEach(()=>{vi.resetAllMocks();vi.stubEnv("QMS_PUBLIC_ORIGIN",origin);authenticate.mockResolvedValue(context);list.mockResolvedValue({suppliers:[]});record.mockResolvedValue({id,revision:1});assign.mockResolvedValue({id,version:1});});
describe("supplier qualification HTTP boundary",()=>{
  it("uses session-derived scope and returns private receipts",async()=>{
    const response=await POST(request(command));expect(response.status).toBe(201);expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(record).toHaveBeenCalledWith(context,command);
    expect((await GET(new NextRequest(endpoint+"?supplierId="+id))).status).toBe(200);
    expect(list).toHaveBeenCalledWith(context,"",id,1,"ALL");
  });
  it("validates bounded queue navigation and derives scope only from the authenticated session",async()=>{
    expect((await GET(new NextRequest(endpoint+"?query=%20Acme%20&queue=OWNER_GAP&page=2&supplierId="+id))).status).toBe(200);
    expect(list).toHaveBeenCalledWith(context,"Acme",id,2,"OWNER_GAP");
    list.mockClear();
    for(const query of ["queue=UNKNOWN","page=0","page=10001","page=1.5","query="+("a".repeat(121)),
      "supplierId=invalid","organizationId=foreign","observedOn=2000-01-01","queue=ALL&queue=INACTIVE","query=a&query=b"])
      expect((await GET(new NextRequest(endpoint+"?"+query))).status).toBe(422);
    expect(list).not.toHaveBeenCalled();
  });
  it("records only exact, reasoned owner revisions with paired procurement grants",async()=>{
    const ownerUserId="c1234567-1234-4234-8234-123456789012",assignment={operation:"ASSIGN",supplierId:id,ownerUserId,expectedVersion:0,reason:"Assign review"};
    expect((await POST(request(assignment))).status).toBe(201);
    expect(assign).toHaveBeenCalledWith(context,{supplierId:id,ownerUserId,expectedVersion:0,reason:"Assign review"});
    expect(record).not.toHaveBeenCalled();expect(register).not.toHaveBeenCalled();
    assign.mockClear();
    for(const bad of [{...assignment,reason:"  "},{...assignment,expectedVersion:-1},{...assignment,organizationId:"foreign"},{...assignment,ownerUserId:"not-uuid"}])
      expect((await POST(request(bad))).status).toBe(422);
    expect((await POST(request(assignment,"https://foreign.invalid"))).status).toBe(403);
    authenticate.mockResolvedValue({...context,grants:context.grants.slice(0,1)});
    expect((await POST(request(assignment))).status).toBe(403);
    expect(assign).not.toHaveBeenCalled();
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
