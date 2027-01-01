import {randomUUID} from "node:crypto";
import {NextRequest} from "next/server";
import {afterAll,beforeAll,describe,expect,it,vi} from "vitest";
import {db} from "@/lib/db";
import type {AuthorizationContext} from "@/lib/security/authorization";
import {AuthenticationRequiredError} from "@/lib/security/authenticated-request";
import {GET as folders,POST as change} from "./route";
import {GET as documents} from "../documents/route";
import {POST as command} from "../documents/commands/route";
import {PrismaDocumentFileAttachmentStore} from "@/lib/documents/file-attachment-store";

const {authenticateRequest}=vi.hoisted(()=>({authenticateRequest:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",async original=>({...await original<typeof import("@/lib/security/authenticated-request")>(),authenticateRequest}));
const enabled=process.env.RUN_DEMO_FIXTURE_INTEGRATION==="1";
const expected="postgresql://trace_qms_test:local_integration_test_only@127.0.0.1:5433/trace_qms_integration_test?schema=public";
const origin="https://synthetic.example.invalid",base=origin+"/api/document-folders";
async function lab(){
  const org=await db.organization.create({data:{loginCode:"folders-"+randomUUID(),legalName:"Synthetic folder lab",displayName:"Synthetic folder lab"}});
  const user=await db.user.create({data:{organizationId:org.id,email:"folder-reviewer@example.invalid",firstName:"Synthetic",lastName:"Reviewer",status:"ACTIVE"}});
  const context:AuthorizationContext={organizationId:org.id,userId:user.id,userState:"ACTIVE",grants:["document.read","document.create"].map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))};
  const type=await db.documentType.create({data:{organizationId:org.id,code:"SYN",name:"Synthetic SOP"}});
  const makeDoc=async(number:string)=>db.document.create({data:{organizationId:org.id,documentTypeId:type.id,documentNumber:number,title:"Synthetic "+number}});
  const first=await makeDoc("FOL-001"),second=await makeDoc("FOL-002");
  const v1=await db.documentVersion.create({data:{organizationId:org.id,documentId:first.id,versionNumber:1,revisionLabel:"1.0",status:"SUPERSEDED",authoredByUserId:user.id,effectiveAt:new Date("2025-01-01"),contentHash:"a".repeat(64),changeSummary:"Synthetic prior"}});
  const v2=await db.documentVersion.create({data:{organizationId:org.id,documentId:first.id,versionNumber:2,revisionLabel:"2.0",status:"EFFECTIVE",authoredByUserId:user.id,effectiveAt:new Date("2026-01-01"),contentHash:"b".repeat(64),changeSummary:"Synthetic current"}});
  await db.document.update({where:{id:first.id},data:{currentVersionId:v2.id}});
  await db.documentVersion.create({data:{organizationId:org.id,documentId:second.id,versionNumber:1,revisionLabel:"0.1",status:"DRAFT",authoredByUserId:user.id,contentHash:"c".repeat(64),changeSummary:"Synthetic draft"}});
  return {context,first,second,v1,v2};
}
const post=(body:unknown,requestOrigin=origin)=>change(new NextRequest(base,{method:"POST",headers:{origin:requestOrigin,"content-type":"application/json"},body:JSON.stringify(body)}));
const tree=async()=>(await (await folders(new NextRequest(base+"?view=tree"))).json()).data;
const register=async(query:string)=>(await (await documents(new NextRequest(origin+"/api/documents?"+query))).json()).data;
describe.skipIf(!enabled)("document folder navigation and audited starter setup on migrated PostgreSQL",()=>{
  beforeAll(()=>{expect(process.env.DATABASE_URL).toBe(expected);vi.stubEnv("QMS_PUBLIC_ORIGIN",origin);});
  afterAll(async()=>{vi.unstubAllEnvs();await db.$disconnect();});
  it("creates only missing folders and safely reuses concurrent setup; filters complete revision history by exact tenant folder and unfiled",async()=>{
    const own=await lab(),other=await lab();
    authenticateRequest.mockResolvedValue(own.context);
    const existing=await post({operation:"CREATE_FOLDER",parentFolderId:null,name:"technical"});
    expect(existing.status).toBe(201);const technical=(await existing.json()).data.id;
    const custom=(await (await post({operation:"CREATE_FOLDER",parentFolderId:null,name:"Custom"})).json()).data.id;
    expect((await post({operation:"PLACE_DOCUMENT",documentId:own.first.id,folderId:custom})).status).toBe(200);
    const results=await Promise.all([post({operation:"ENSURE_LABORATORY_FOLDERS"}),post({operation:"ENSURE_LABORATORY_FOLDERS"})]);
    expect(results.map(r=>r.status)).toEqual([200,200]);const setup=await Promise.all(results.map(r=>r.json()));
    expect(setup.map(s=>s.data.created).sort((a,b)=>a-b)).toEqual([0,9]);
    const t=await tree();expect(t).toMatchObject({totalDocuments:2,unfiledDocuments:1});expect(t.folders).toHaveLength(11);
    expect(t).not.toHaveProperty("documents");expect(t.folders.filter((f:{parentFolderId:string})=>f.parentFolderId===technical).map((f:{name:string})=>f.name).sort()).toEqual(["Analytical","Post-analytical","Pre-analytical"]);
    expect(t.folders.find((f:{id:string})=>f.id===custom).documentCount).toBe(1);
    expect(await db.auditEvent.count({where:{organizationId:own.context.organizationId,action:"DOCUMENT_FOLDER_CREATED"}})).toBe(11);
    const first=await register("folderId="+custom+"&limit=1");
    expect(first.items).toHaveLength(1);expect(first.nextCursor).toBeTruthy();
    const second=await register("folderId="+custom+"&limit=1&cursor="+encodeURIComponent(first.nextCursor));
    expect([...first.items,...second.items].map(r=>r.id).sort()).toEqual([own.v1.id,own.v2.id].sort());
    expect((await register("folderId="+custom+"&status=EFFECTIVE&query=FOL-001")).items.map((r:{id:string})=>r.id)).toEqual([own.v2.id]);
    expect((await register("folderId=unfiled")).items.map((r:{documentId:string})=>r.documentId)).toEqual([own.second.id]);
    authenticateRequest.mockResolvedValue(other.context);
    const foreign=(await (await post({operation:"CREATE_FOLDER",parentFolderId:null,name:"Foreign"})).json()).data.id;
    expect((await register("folderId="+custom)).items).toEqual([]);
    expect((await post({operation:"PLACE_DOCUMENT",documentId:own.first.id,folderId:foreign})).status).toBe(403);
    authenticateRequest.mockResolvedValue(own.context);
    expect((await post({operation:"PLACE_DOCUMENT",documentId:own.first.id,folderId:foreign})).status).toBe(403);
    expect((await post({operation:"DELETE_FOLDER",folderId:custom})).status).toBe(409);
    const analytic=t.folders.find((f:{name:string})=>f.name==="Analytical").id;
    expect((await post({operation:"MOVE_FOLDER",folderId:technical,parentFolderId:analytic})).status).toBe(409);
    expect((await post({operation:"PLACE_DOCUMENT",documentId:own.first.id,folderId:analytic})).status).toBe(200);
    expect((await post({operation:"PLACE_DOCUMENT",documentId:own.first.id,folderId:analytic})).status).toBe(200);
    expect((await post({operation:"PLACE_DOCUMENT",documentId:own.first.id,folderId:null})).status).toBe(200);
    expect((await post({operation:"PLACE_DOCUMENT",documentId:own.first.id,folderId:null})).status).toBe(200);
    expect((await tree()).unfiledDocuments).toBe(2);
    expect(await db.auditEvent.count({where:{organizationId:own.context.organizationId,entityId:own.first.id,action:"DOCUMENT_FOLDER_PLACEMENT_CHANGED"}})).toBe(3);
    expect((await register("folderId=unfiled")).items).toHaveLength(3);
    expect(await db.documentVersion.findUnique({where:{id:own.v2.id}})).toMatchObject({status:"EFFECTIVE",contentHash:own.v2.contentHash,documentId:own.first.id});
    expect((await db.document.findUnique({where:{id:own.first.id}}))?.currentVersionId).toBe(own.v2.id);
  });
  it("paginates literal identity filing and atomically audits exact selected placements, conflicts and retries",async()=>{
    const own=await lab(),other=await lab();
    authenticateRequest.mockResolvedValue(own.context);
    const create=async(name:string)=>(await (await post({operation:"CREATE_FOLDER",parentFolderId:null,name})).json()).data.id as string;
    const a=await create("Analytical"),b=await create("Validation");
    authenticateRequest.mockResolvedValue(other.context);const foreign=await create("Foreign");
    authenticateRequest.mockResolvedValue(own.context);
    await db.document.createMany({data:Array.from({length:60},(_,n)=>({organizationId:own.context.organizationId,documentTypeId:own.first.documentTypeId,
      documentNumber:"BULK-"+String(n).padStart(3,"0"),title:"Synthetic 100% filing"}))});
    const filing=async(query="")=>{
      const res=await folders(new NextRequest(base+"?view=filing"+query));expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toContain("no-store");return (await res.json()).data;
    };
    const first=await filing("&query=100%25"),second=await filing("&query=100%25&page=2");
    expect(first).toMatchObject({total:60,page:1,pageSize:50,hasMore:true});expect(first.rows).toHaveLength(50);
    expect(second).toMatchObject({total:60,page:2,hasMore:false});expect(second.rows).toHaveLength(10);
    expect(new Set([...first.rows,...second.rows].map(r=>r.documentId)).size).toBe(60);
    expect((await filing("&folderId=unfiled")).total).toBe(62);
    expect((await filing("&query=FOL")).total).toBe(2);
    const rows=[{documentId:own.first.id,expectedFolderId:null},{documentId:own.second.id,expectedFolderId:null}];
    const bulk=(folderId:string|null,documents:unknown[]=rows)=>post({operation:"PLACE_DOCUMENTS",folderId,documents,reason:"Reviewed folder classification"});
    expect((await bulk(foreign)).status).toBe(403);
    expect((await bulk(a,[rows[0],{documentId:other.first.id,expectedFolderId:null}])).status).toBe(403);
    expect((await filing("&folderId="+a)).total).toBe(0);
    const saved=await bulk(a);expect(saved.status).toBe(200);expect((await saved.json()).data).toEqual({changed:2,unchanged:0});
    const retry=await bulk(a);expect((await retry.json()).data).toEqual({changed:0,unchanged:2});
    expect((await filing("&folderId="+a)).total).toBe(2);
    const extra={documentId:first.rows[0].documentId,expectedFolderId:null};
    expect((await bulk(b,[rows[0],extra])).status).toBe(409);
    expect((await filing("&folderId="+b)).total).toBe(0);
    const concurrent=await Promise.all([bulk(b,[extra]),bulk(a,[extra])]);
    expect(concurrent.map(r=>r.status).sort()).toEqual([200,409]);
    expect((await filing("&folderId=unfiled")).total).toBe(59);
    const receipts=await db.auditEvent.findMany({where:{organizationId:own.context.organizationId,action:"DOCUMENT_FOLDER_PLACEMENT_CHANGED"}});
    expect(receipts).toHaveLength(3);
    expect(receipts.filter(r=>r.entityId===own.first.id||r.entityId===own.second.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({entityId:own.first.id,actorUserId:own.context.userId,reason:"Reviewed folder classification",metadata:{priorFolderId:null,folderId:a,source:"FILING_REGISTER",selectionSize:2}}),
      expect.objectContaining({entityId:own.second.id,actorUserId:own.context.userId,reason:"Reviewed folder classification",metadata:{priorFolderId:null,folderId:a,source:"FILING_REGISTER",selectionSize:2}}),
    ]));
    expect((await db.document.findUnique({where:{id:own.first.id}}))?.currentVersionId).toBe(own.v2.id);
    expect(await db.documentVersion.findUnique({where:{id:own.v2.id}})).toMatchObject({status:"EFFECTIVE",contentHash:own.v2.contentHash});
    expect((await folders(new NextRequest(base+"?view=filing&page=1&page=2"))).status).toBe(422);
    expect((await folders(new NextRequest(base+"?view=filing&organizationId="+other.context.organizationId))).status).toBe(422);
    authenticateRequest.mockResolvedValueOnce({...own.context,grants:own.context.grants.slice(0,1)});
    expect((await bulk(null,rows)).status).toBe(403);
    authenticateRequest.mockResolvedValueOnce({...own.context,grants:own.context.grants.slice(1)});
    expect((await bulk(null,rows)).status).toBe(403);
  },30000);
  it("creates a filed draft and placement audit atomically, then pages only unbound drafts with exact tenant/folder scope",async()=>{
    const own=await lab(),other=await lab();
    authenticateRequest.mockResolvedValue(other.context);
    const foreign=(await (await post({operation:"CREATE_FOLDER",parentFolderId:null,name:"Foreign"})).json()).data.id;
    authenticateRequest.mockResolvedValue(own.context);
    const local=(await (await post({operation:"CREATE_FOLDER",parentFolderId:null,name:"Analytical"})).json()).data.id;
    const create=async(number:string,folderId:string|null,requestOrigin=origin,extra={})=>command(new NextRequest(origin+"/api/documents/commands",{
      method:"POST",headers:{origin:requestOrigin,"content-type":"application/json"},body:JSON.stringify({operation:"CREATE_DRAFT",documentTypeId:own.first.documentTypeId,
      documentNumber:number,title:"Synthetic 100%_ review",versionNumber:1,revisionLabel:"0.1",contentText:"Synthetic content",changeSummary:"Initial draft",folderId,...extra})}));
    const counts=async()=>Promise.all([db.document.count({where:{organizationId:own.context.organizationId}}),
      db.documentVersion.count({where:{organizationId:own.context.organizationId}}),db.auditEvent.count({where:{organizationId:own.context.organizationId}})]);
    const before=await counts();
    expect((await create("FORBIDDEN-1",foreign)).status).toBe(403);
    expect((await create("FORBIDDEN-2",randomUUID())).status).toBe(403);
    expect((await create("FORBIDDEN-3",local,"https://foreign.example.invalid")).status).toBe(403);
    expect((await create("FORBIDDEN-4",local,origin,{organizationId:other.context.organizationId})).status).toBe(422);
    authenticateRequest.mockResolvedValueOnce({...own.context,grants:own.context.grants.filter(g=>g.permission==="document.create")});
    expect((await create("FORBIDDEN-5",local)).status).toBe(403);
    expect(await counts()).toEqual(before);
    const saved=await create("CREATED-1",local);expect(saved.status).toBe(200);
    const draft=(await saved.json()).data;
    expect(draft).toMatchObject({status:"DRAFT",revisionLabel:"0.1",lockVersion:0});
    expect(await counts()).toEqual([before[0]+1,before[1]+1,before[2]+2]);
    expect(await db.auditEvent.findFirst({where:{organizationId:own.context.organizationId,entityId:draft.documentId,action:"DOCUMENT_FOLDER_PLACEMENT_CHANGED"}}))
      .toMatchObject({reason:"Initial folder selected during draft creation",actorUserId:own.context.userId,metadata:{priorFolderId:null,folderId:local,source:"DRAFT_CREATION",selectionSize:1}});
    expect((await register("folderId="+local+"&attachment=unbound&status=DRAFT")).items).toMatchObject([{id:draft.id,lockVersion:0,status:"DRAFT"}]);
    expect((await register("folderId=unfiled&documentId="+draft.documentId)).items).toEqual([]);
    const file=await db.fileObject.create({data:{organizationId:own.context.organizationId,storageKey:"synthetic/"+randomUUID(),originalName:"synthetic.txt",
      mimeType:"text/plain",status:"AVAILABLE",sizeBytes:8,sha256:"d".repeat(64),uploadedByUserId:own.context.userId}});
    expect(await new PrismaDocumentFileAttachmentStore().attach({organizationId:own.context.organizationId,versionId:draft.id,
      expectedLockVersion:0,fileId:file.id,actorUserId:own.context.userId,sha256:file.sha256,originalName:file.originalName,occurredAt:new Date()})).toBe(true);
    expect((await register("folderId="+local+"&attachment=unbound&status=DRAFT")).items).toEqual([]);
    expect((await register("folderId="+local+"&status=DRAFT")).items).toHaveLength(1);
    const ids=Array.from({length:30},()=>randomUUID());
    await db.document.createMany({data:ids.map((id,n)=>({id,organizationId:own.context.organizationId,documentTypeId:own.first.documentTypeId,
      documentNumber:"PAGING-"+n,title:"Synthetic 100%_ review"}))});
    await db.documentVersion.createMany({data:ids.map(documentId=>({organizationId:own.context.organizationId,documentId,
      versionNumber:1,revisionLabel:"0.1",status:"DRAFT",authoredByUserId:own.context.userId,contentHash:"e".repeat(64),changeSummary:"Synthetic paging"}))});
    const first=await register("status=DRAFT&attachment=unbound&query=100%25_&limit=25");
    const second=await register("status=DRAFT&attachment=unbound&query=100%25_&limit=25&cursor="+encodeURIComponent(first.nextCursor));
    expect(first.items).toHaveLength(25);expect(second.items).toHaveLength(5);expect(second.nextCursor).toBeNull();
    expect(new Set([...first.items,...second.items].map(r=>r.documentId))).toEqual(new Set(ids));
    expect((await register("query=100%25_&folderId=unfiled&status=DRAFT&attachment=unbound")).items).toHaveLength(25);
    expect((await register("query=100%25x&status=DRAFT&attachment=unbound")).items).toEqual([]);
    expect((await documents(new NextRequest(origin+"/api/documents?status=EFFECTIVE&attachment=unbound"))).status).toBe(422);
    expect((await documents(new NextRequest(origin+"/api/documents?status=DRAFT&attachment=unbound&attachment=unbound"))).status).toBe(422);
    authenticateRequest.mockResolvedValueOnce({...own.context,grants:own.context.grants.filter(g=>g.permission==="document.read")});
    expect((await documents(new NextRequest(origin+"/api/documents?status=DRAFT&attachment=unbound"))).status).toBe(403);
    authenticateRequest.mockResolvedValue(other.context);
    expect((await register("status=DRAFT&attachment=unbound&documentId="+draft.documentId)).items).toEqual([]);
  },30000);
  it("rejects foreign origins, forbidden scope, malformed/duplicate selectors and caller-supplied tenant context",async()=>{
    const own=await lab();authenticateRequest.mockResolvedValue(own.context);
    const read=await folders(new NextRequest(base+"?view=tree"));expect(read.headers.get("cache-control")).toContain("no-store");
    expect((await post({operation:"ENSURE_LABORATORY_FOLDERS"},"https://foreign.example.invalid")).status).toBe(403);
    expect((await post({operation:"ENSURE_LABORATORY_FOLDERS",organizationId:own.context.organizationId})).status).toBe(422);
    expect((await folders(new NextRequest(base+"?view=tree&view=tree"))).status).toBe(422);
    expect((await folders(new NextRequest(base+"?organizationId="+own.context.organizationId))).status).toBe(422);
    authenticateRequest.mockResolvedValueOnce({...own.context,grants:own.context.grants.filter(g=>g.permission==="document.read")});
    expect((await post({operation:"ENSURE_LABORATORY_FOLDERS"})).status).toBe(403);
    authenticateRequest.mockResolvedValueOnce({...own.context,grants:[]});
    expect((await folders(new NextRequest(base+"?view=tree"))).status).toBe(403);
    authenticateRequest.mockRejectedValueOnce(new AuthenticationRequiredError());
    expect((await folders(new NextRequest(base+"?view=tree"))).status).toBe(401);
    expect((await tree()).folders).toEqual([]);
  });
  it("reads an exact identity placement with hierarchy paths, rejects other tenants and preserves guarded filing",async()=>{
    const own=await lab(),other=await lab();
    authenticateRequest.mockResolvedValue(own.context);
    const technical=(await (await post({operation:"CREATE_FOLDER",parentFolderId:null,name:"Technical"})).json()).data.id;
    const analytical=(await (await post({operation:"CREATE_FOLDER",parentFolderId:technical,name:"Analytical"})).json()).data.id;
    const get=(documentId:string,extra="")=>folders(new NextRequest(base+"?view=placement&documentId="+documentId+extra));
    const unfiled=await get(own.first.id);
    expect(unfiled.status).toBe(200);
    expect(unfiled.headers.get("cache-control")).toContain("no-store");
    expect((await unfiled.json()).data).toEqual({documentId:own.first.id,folderId:null,folders:[{id:technical,label:"Technical"},{id:analytical,label:"Technical / Analytical"}]});
    expect((await get(other.first.id)).status).toBe(403);
    expect((await get(own.first.id,"&documentId="+other.first.id)).status).toBe(422);
    expect((await get(own.first.id,"&organizationId="+other.context.organizationId)).status).toBe(422);
    authenticateRequest.mockResolvedValue({...own.context,grants:own.context.grants.slice(0,1)});
    expect((await get(own.first.id)).status).toBe(200);
    const move={operation:"PLACE_DOCUMENTS",folderId:analytical,documents:[{documentId:own.first.id,expectedFolderId:null}],reason:"File from revision detail"};
    expect((await post(move)).status).toBe(403);
    authenticateRequest.mockResolvedValue(own.context);
    expect((await post(move)).status).toBe(200);
    expect((await (await get(own.first.id)).json()).data.folderId).toBe(analytical);
    expect((await post({...move,folderId:technical})).status).toBe(409);
    expect((await (await get(own.first.id)).json()).data.folderId).toBe(analytical);
    expect(await db.documentVersion.findUnique({where:{id:own.v2.id}})).toMatchObject({status:"EFFECTIVE",contentHash:own.v2.contentHash});
    expect(await db.auditEvent.count({where:{organizationId:own.context.organizationId,entityId:own.first.id,action:"DOCUMENT_FOLDER_PLACEMENT_CHANGED"}})).toBe(1);
    authenticateRequest.mockResolvedValue({...own.context,grants:[]});
    expect((await get(own.first.id)).status).toBe(403);
  });
});
