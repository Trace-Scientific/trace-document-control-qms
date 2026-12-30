import {beforeEach,describe,it,expect,vi} from "vitest";
import type {AuthorizationContext} from "@/lib/security/authorization";
import {readAcknowledgmentOversight} from "./oversight";
const {query}=vi.hoisted(()=>({query:vi.fn()}));
vi.mock("@/lib/db",()=>({db:{$queryRaw:query}}));
const context:AuthorizationContext={organizationId:"org",userId:"manager",userState:"ACTIVE",
  grants:["document.read","document.distribute"].map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))};
beforeEach(()=>vi.resetAllMocks());
describe("exact acknowledgment oversight",()=>{
  it.each([
    {...context,grants:[]},{...context,userState:"SUSPENDED" as const},
    {...context,grants:context.grants.slice(0,1)},{...context,grants:context.grants.slice(1)},
    {...context,grants:context.grants.map(g=>({...g,scopeType:"SITE" as const,scopeId:"site"}))},
  ])("denies unauthorized callers before reading data",async caller=>{
    await expect(readAcknowledgmentOversight(caller,"assignment")).rejects.toThrow("Access denied");
    expect(query).not.toHaveBeenCalled();
  });
  it("uses exact session organization, assignment and current effective revision; returns only selected metadata",async()=>{
    query.mockResolvedValue([{assignmentId:"assignment",documentVersionId:"revision",title:"SOP",documentNumber:"SOP-1",revisionLabel:"1",recipient:"Synthetic Recipient",dueAt:new Date("2026-12-31T12:00:00Z"),assignedAt:new Date("2026-12-30T12:00:00Z")}]);
    expect(await readAcknowledgmentOversight(context,"assignment")).toEqual({assignmentId:"assignment",documentVersionId:"revision",title:"SOP",documentNumber:"SOP-1",revisionLabel:"1",recipient:"Synthetic Recipient",dueAt:"2026-12-31T12:00:00.000Z",assignedAt:"2026-12-30T12:00:00.000Z"});
    const [parts,org,id]=query.mock.calls[0];
    const sql=parts.join("?");
    expect([org,id]).toEqual(["org","assignment"]);
    expect(sql).toContain('a."organizationId"=?::uuid AND a.id=?::uuid');
    expect(sql).toContain("a.status='ASSIGNED' AND v.status='EFFECTIVE'");
    expect(sql).toContain('d."currentVersionId"=v.id');
    expect(sql).not.toContain("contentText");
    expect(sql).not.toContain("contentHash");
  });
  it("treats unknown, foreign and no-longer-current records uniformly",async()=>{
    query.mockResolvedValue([]);
    expect(await readAcknowledgmentOversight(context,"missing")).toBeNull();
  });
});
