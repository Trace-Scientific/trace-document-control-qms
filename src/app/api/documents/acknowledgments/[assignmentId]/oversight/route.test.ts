import {NextRequest} from "next/server";
import {beforeEach,describe,it,expect,vi} from "vitest";
import {GET} from "./route";
import {AuthenticationRequiredError} from "@/lib/security/authenticated-request";
const {authenticate,read}=vi.hoisted(()=>({authenticate:vi.fn(),read:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",()=>({authenticateRequest:authenticate,AuthenticationRequiredError:class AuthenticationRequiredError extends Error{}}));
vi.mock("@/lib/acknowledgments/oversight",()=>({readAcknowledgmentOversight:read}));
const id="11111111-1111-4111-8111-111111111111";
const context={organizationId:"session-org",userId:"session-user"};
const params=(assignmentId=id)=>({params:Promise.resolve({assignmentId})});
const request=(query="")=>new NextRequest("http://localhost/api/documents/acknowledgments/"+id+"/oversight"+query);
beforeEach(()=>{vi.resetAllMocks();authenticate.mockResolvedValue(context);read.mockResolvedValue({assignmentId:id});});
describe("acknowledgment oversight route",()=>{
  it("derives tenant and actor from session and is explicitly private and read-only",async()=>{
    const response=await GET(request(),params());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(read).toHaveBeenCalledWith(context,id);
  });
  it.each(["?organizationId=foreign","?userId=someone","?download=1","?assignmentId=other"])("rejects extraneous request parameter %s",async query=>{
    expect((await GET(request(query),params())).status).toBe(422);
    expect(read).not.toHaveBeenCalled();
  });
  it("rejects invalid identifiers",async()=>{
    expect((await GET(request(),params("not-a-uuid"))).status).toBe(422);
    expect(read).not.toHaveBeenCalled();
  });
  it("fails closed before or during access and returns a uniform unavailable response",async()=>{
    authenticate.mockRejectedValueOnce(new AuthenticationRequiredError());
    expect((await GET(request(),params())).status).toBe(401);
    expect(read).not.toHaveBeenCalled();
    read.mockRejectedValueOnce(new Error("Access denied"));
    expect((await GET(request(),params())).status).toBe(403);
    read.mockResolvedValueOnce(null);
    expect((await GET(request(),params())).status).toBe(404);
  });
});
