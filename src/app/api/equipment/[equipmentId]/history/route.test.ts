import {beforeEach,describe,expect,it,vi} from "vitest";
import {NextRequest} from "next/server";
import {GET} from "./route";
const mocks=vi.hoisted(()=>({auth:vi.fn(),query:vi.fn(),transaction:vi.fn(),canQuality:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",async original=>({...await original<typeof import("@/lib/security/authenticated-request")>(),authenticateRequest:mocks.auth}));
vi.mock("@/lib/db",()=>({db:{$transaction:mocks.transaction}}));
vi.mock("@/lib/quality/source-follow-up",()=>({canReadQualityFollowUp:mocks.canQuality}));
const equipmentId="11111111-1111-4111-8111-111111111111",organizationId="22222222-2222-4222-8222-222222222222",fileId="33333333-3333-4333-8333-333333333333";
const entry={id:equipmentId,kind:"EVENT",occurredAt:new Date("2027-01-02T00:00:00Z"),label:"CALIBRATED",summary:"Synthetic",evidenceFileId:fileId};
const ctx={organizationId,userId:equipmentId,userState:"ACTIVE",grants:[{scopeType:"ORGANIZATION",scopeId:null,permission:"equipment.read"}]};
const req=(query="",id=equipmentId)=>GET(new NextRequest("https://qms.example.test/api/equipment/"+id+"/history"+query),{params:Promise.resolve({equipmentId:id})});
describe("equipment history HTTP contract",()=>{
 beforeEach(()=>{vi.resetAllMocks();mocks.auth.mockResolvedValue(ctx);mocks.canQuality.mockReturnValue(true);mocks.transaction.mockImplementation(fn=>fn({$queryRaw:mocks.query}));});
 it("rejects invalid and repeated pages before reading",async()=>{
  for(const query of ["?page=0","?page=01","?page=1&page=2","?organizationId=foreign"])expect((await req(query)).status).toBe(422);
  expect(mocks.transaction).not.toHaveBeenCalled();
 });
 it("denies a caller without equipment read and a missing scoped instrument",async()=>{
  mocks.auth.mockResolvedValue({...ctx,grants:[]});expect((await req("?page=1")).status).toBe(403);expect(mocks.transaction).not.toHaveBeenCalled();
  mocks.auth.mockResolvedValue(ctx);mocks.query.mockResolvedValueOnce([]);expect((await req("?page=1")).status).toBe(404);expect(mocks.query).toHaveBeenCalledTimes(1);
 });
 it("scopes page and count to exact equipment and omits evidence identifiers",async()=>{
  mocks.query.mockResolvedValueOnce([{id:equipmentId}]).mockResolvedValueOnce([{total:51}]).mockResolvedValueOnce([entry]);
  const res=await req("?page=2");expect(res.status).toBe(200);expect(res.headers.get("cache-control")).toBe("private, no-store");
  const body=await res.json();expect(body.data).toMatchObject({equipmentId,page:2,pageSize:50,total:51,hasMore:false,canReviewQuality:true,rows:[{hasEvidence:true}]});
  expect(JSON.stringify(body)).not.toContain(fileId);
  for(const [query] of mocks.query.mock.calls){expect(query.values).toContain(organizationId);expect(query.values).toContain(equipmentId);}
  expect(mocks.query.mock.calls[2][0].values.slice(-2)).toEqual([50,50]);
 });
 it("keeps the existing unpaged contract for legacy clients",async()=>{
  mocks.query.mockResolvedValueOnce([{id:equipmentId}]).mockResolvedValueOnce([entry]);expect(await (await req()).json()).toMatchObject({data:[{evidenceFileId:fileId}],canReviewQuality:true});
 });
});
