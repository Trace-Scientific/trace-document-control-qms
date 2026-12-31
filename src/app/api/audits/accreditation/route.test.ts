import { NextRequest } from "next/server";
import { beforeEach,describe,expect,it,vi } from "vitest";
import { POST } from "./route";
import { evaluateAuthorization } from "@/lib/security/authorization";
import type { AuthorizationContext } from "@/lib/security/authorization";
const {authenticate,revise,create,addFinding}=vi.hoisted(()=>({authenticate:vi.fn(),revise:vi.fn(),create:vi.fn(),addFinding:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",()=>({
  authenticateRequest:authenticate,AuthenticationRequiredError:class AuthenticationRequiredError extends Error{},
}));
vi.mock("@/lib/audits/accreditation",()=>({
  AuditAccreditationError:class AuditAccreditationError extends Error{},
  AuditAccreditationService:class {reviseAssignment=revise;createAudit=create;addFinding=addFinding;},
}));
vi.mock("@/lib/audits/accreditation-records",()=>({
  accreditationPermissions:(context:AuthorizationContext)=>({
    auditRead:evaluateAuthorization(context,{organizationId:context.organizationId,permission:"audit.read"}).allowed,
    auditManage:evaluateAuthorization(context,{organizationId:context.organizationId,permission:"audit.manage"}).allowed,
  }),
}));
const organizationId="718d3440-4ff9-4f43-9a92-d9f2029b5ce7",auditId="718d3440-4ff9-4f43-9a92-d9f2029b5ce8",ownerUserId="718d3440-4ff9-4f43-9a92-d9f2029b5ce9";
const context:AuthorizationContext={organizationId,userId:ownerUserId,userState:"ACTIVE",grants:["audit.read","audit.manage"].map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))};
const assignment={ownerUserId,dueOn:"2027-01-31"};
const change={operation:"revise-assignment",auditId,...assignment,expectedVersion:1,reason:"Transfer responsibility"};
const newAudit={operation:"create-audit",auditNumber:"AUD-1",title:"Internal audit",scope:"Synthetic scope",assignment};
const request=(data:unknown,origin:string|null="http://localhost")=>new NextRequest("http://localhost/api/audits/accreditation",{method:"POST",headers:{
  "content-type":"application/json",...(origin?{origin}:{}),
},body:JSON.stringify(data)});
beforeEach(()=>{vi.resetAllMocks();authenticate.mockResolvedValue(context);revise.mockResolvedValue({version:2});create.mockResolvedValue({id:auditId});addFinding.mockResolvedValue({id:auditId});});
describe("audit work assignment requests",()=>{
  it("records initial assignment with creation and revisions with the authenticated scope",async()=>{
    expect((await POST(request(newAudit))).status).toBe(200);
    expect(create).toHaveBeenCalledWith(context,{...newAudit,organizationId});
    const response=await POST(request(change));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(revise).toHaveBeenCalledWith(context,{...change,organizationId});
  });
  it("requires both permissions and authenticated same-origin assignment writes",async()=>{
    for(const grants of [context.grants.slice(0,1),context.grants.slice(1),context.grants.map(g=>({...g,scopeType:"SITE",scopeId:auditId}))]){
      authenticate.mockResolvedValueOnce({...context,grants});
      expect((await POST(request(change))).status).toBe(403);
    }
    expect((await POST(request(change,null))).status).toBe(403);
    expect((await POST(request(newAudit,"https://other.invalid"))).status).toBe(403);
    authenticate.mockResolvedValueOnce({...context,grants:context.grants.slice(1)});
    expect((await POST(request(newAudit))).status).toBe(403);
    expect(revise).not.toHaveBeenCalled();expect(create).not.toHaveBeenCalled();
  });
  it("rejects context injection, partial initial assignments, and invalid date or revision",async()=>{
    for(const data of [{...change,organizationId:auditId},{...change,expectedVersion:"1"},{...change,dueOn:"2027-02-29"},
      {...newAudit,assignment:{ownerUserId}},{...newAudit,assignment:{...assignment,organizationId:auditId}}]){
      expect((await POST(request(data))).status).toBe(400);
    }
    expect(revise).not.toHaveBeenCalled();expect(create).not.toHaveBeenCalled();
  });
});
