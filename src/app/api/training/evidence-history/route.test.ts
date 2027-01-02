import {NextRequest} from "next/server";
import {describe,it,expect,beforeEach,vi} from "vitest";
import {GET,POST} from "./route";
import {AuthenticationRequiredError} from "@/lib/security/authenticated-request";
import {TrainingEvidenceExportLimit} from "@/lib/training/evidence-history";
const m=vi.hoisted(()=>({authenticate:vi.fn(),read:vi.fn(),export:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",async original=>({...await original<typeof import("@/lib/security/authenticated-request")>(),authenticateRequest:m.authenticate}));
vi.mock("@/lib/training/evidence-history",async original=>({...await original<typeof import("@/lib/training/evidence-history")>(),readTrainingEvidence:m.read,exportTrainingEvidence:m.export}));
const origin="https://qms.example.invalid",url=origin+"/api/training/evidence-history",id="10000000-0000-4000-8000-000000000001",context={organizationId:"org"};
const get=(query="")=>GET(new NextRequest(url+query));
const post=(body:unknown,from=origin)=>POST(new NextRequest(url,{method:"POST",headers:{Origin:from,"Content-Type":"application/json"},body:JSON.stringify(body)}));
describe("training evidence history route",()=>{
  beforeEach(()=>{vi.resetAllMocks();m.authenticate.mockResolvedValue(context);m.read.mockResolvedValue({rows:[],total:0});m.export.mockResolvedValue({kind:"ASSESSMENTS",csv:"csv",sha256:"digest"});vi.stubEnv("QMS_PUBLIC_ORIGIN",origin);});
  it("requires authentication and strict exact filters",async()=>{
    const r=await get("?kind=ASSESSMENTS&assignmentId="+id+"&page=2");expect(r.status).toBe(200);expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(m.read).toHaveBeenCalledWith(context,{kind:"ASSESSMENTS",status:"ALL",query:"",assignmentId:id,page:2});
    for(const q of ["?kind=ASSESSMENTS&status=ATTACHED","?page=1&page=2","?organizationId="+id,"?format=csv","?employeeId=bad"])
      expect((await get(q)).status).toBe(422);
    m.authenticate.mockRejectedValueOnce(new AuthenticationRequiredError());expect((await get()).status).toBe(401);
    m.read.mockRejectedValueOnce(new Error("Access denied"));expect((await get()).status).toBe(403);
    vi.unstubAllEnvs();
  });
  it("exports only a same-origin reasoned strict scope",async()=>{
    expect((await post({kind:"ASSESSMENTS",reason:"review"},"https://elsewhere.invalid")).status).toBe(403);
    expect((await post({reason:" "})).status).toBe(422);
    expect((await post({reason:"review",page:1})).status).toBe(422);
    const r=await post({kind:"ASSESSMENTS",assignmentId:id,status:"PASSED",reason:" Audit "});
    expect(r.status).toBe(200);expect(r.headers.get("x-content-sha256")).toBe("digest");expect(await r.text()).toBe("csv");
    expect(m.export).toHaveBeenCalledWith(context,{kind:"ASSESSMENTS",status:"PASSED",query:"",assignmentId:id,reason:"Audit"});
    m.export.mockRejectedValueOnce(new TrainingEvidenceExportLimit("Narrow filters"));expect((await post({reason:"review"})).status).toBe(422);
    vi.unstubAllEnvs();
  });
});
