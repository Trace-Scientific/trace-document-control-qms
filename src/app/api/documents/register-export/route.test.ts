import {NextRequest} from "next/server";
import {beforeEach,describe,expect,it,vi} from "vitest";
import {GET} from "./route";
import {AuthenticationRequiredError} from "@/lib/security/authenticated-request";
import {DocumentRegisterError} from "@/lib/documents/register-export";
const {authenticate,exportRegister}=vi.hoisted(()=>({authenticate:vi.fn(),exportRegister:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",async original=>({...await original<typeof import("@/lib/security/authenticated-request")>(),authenticateRequest:authenticate}));
vi.mock("@/lib/documents/register-export",async original=>({...await original<typeof import("@/lib/documents/register-export")>(),exportDocumentRegister:exportRegister}));
const context={organizationId:"tenant",userId:"user"};
const request=(query="")=>new NextRequest("https://synthetic.example.invalid/api/documents/register-export?"+query);
beforeEach(()=>{vi.resetAllMocks();authenticate.mockResolvedValue(context);exportRegister.mockResolvedValue({csv:"register",rowCount:1,sha256:"a".repeat(64)});});
describe("document register download route",()=>{
  it("rejects anonymous callers",async()=>{
    authenticate.mockRejectedValue(new AuthenticationRequiredError());
    expect((await GET(request())).status).toBe(401);expect(exportRegister).not.toHaveBeenCalled();
  });
  it("rejects duplicate, unsupported, invalid and cross-tenant parameters",async()=>{
    for(const query of ["status=DRAFT&status=EFFECTIVE","status=UNKNOWN","folderId=bad","organizationId=other","cursor=abc","limit=1","attachment=unbound","includeSubfolders=true","folderId=unfiled&includeSubfolders=true","includeSubfolders=false"]){
      expect((await GET(request(query))).status).toBe(422);
    }
    expect(exportRegister).not.toHaveBeenCalled();
  });
  it("returns a private CSV attachment with digest and exact row count",async()=>{
    const res=await GET(request("folderId=unfiled&query=SOP&status=EFFECTIVE"));
    expect(res.status).toBe(200);expect(await res.text()).toBe("register");
    expect(res.headers.get("cache-control")).toBe("private, no-store");expect(res.headers.get("content-disposition")).toContain("trace-qms-document-register.csv");
    expect(res.headers.get("x-content-sha256")).toBe("a".repeat(64));expect(res.headers.get("x-register-row-count")).toBe("1");
    expect(exportRegister).toHaveBeenCalledWith(context,{organizationId:"tenant",scope:{folderId:"unfiled",query:"SOP",status:"EFFECTIVE"}});
  });
  it("fails closed on permissions, unavailable scope, or unexpected errors",async()=>{
    for(const [error,status] of [[new Error("Access denied"),403],[new DocumentRegisterError("Narrow scope"),409],[new Error("unexpected"),500]] as const){
      exportRegister.mockRejectedValue(error);expect((await GET(request())).status).toBe(status);
    }
  });
});
