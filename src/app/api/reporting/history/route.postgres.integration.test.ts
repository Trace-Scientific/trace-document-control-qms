import {createHash,randomUUID} from "node:crypto";
import {NextRequest} from "next/server";
import {afterAll,beforeAll,describe,expect,it,vi} from "vitest";
import {db} from "@/lib/db";
import {ReportingService} from "@/lib/reporting/reporting";
import {reportSourceCatalog,reportSourceKeys} from "@/lib/reporting/report-source-catalog";
import {sha256Json} from "@/lib/reporting/report-integrity";
import type {AuthorizationContext} from "@/lib/security/authorization";
import {AuthenticationRequiredError} from "@/lib/security/authenticated-request";
import {GET as documentList} from "@/app/api/documents/route";
import {GET as recordList} from "@/app/api/records/register/route";
import {GET as listHistory} from "./route";
import {GET as sourceRecords} from "./[executionId]/source-records/route";
import {GET as detail,POST as finalize} from "./[executionId]/route";
import {GET as listDefinitions,POST as reportCommand} from "../route";
import {GET as exportReport,POST as legacyFinalize} from "../finalized/route";

const {authenticateRequest}=vi.hoisted(()=>({authenticateRequest:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",async importOriginal=>({...await importOriginal<typeof import("@/lib/security/authenticated-request")>(),authenticateRequest}));
const enabled=process.env.RUN_DEMO_FIXTURE_INTEGRATION==="1";
const databaseUrl="postgresql://trace_qms_test:local_integration_test_only@127.0.0.1:5433/trace_qms_integration_test?schema=public";
const origin="https://synthetic.example.invalid",path=origin+"/api/reporting/history",service=new ReportingService();
const result=[{status:"OPEN",count:3}],digest=sha256Json(result),review={expectedResultSha256:digest,reason:"Verified synthetic report"};
const params=(id:string)=>({params:Promise.resolve({executionId:id})});
function mutation(url:string,body:unknown,requestOrigin=origin){
  return new NextRequest(url,{method:"POST",headers:{origin:requestOrigin,"content-type":"application/json"},body:JSON.stringify(body)});
}
async function tenant(){
  const organization=await db.organization.create({data:{loginCode:"report-"+randomUUID(),legalName:"Synthetic Reporting Laboratory",displayName:"Synthetic Reporting Laboratory"}});
  const user=await db.user.create({data:{organizationId:organization.id,email:"reviewer@example.invalid",firstName:"Synthetic",lastName:"Reviewer",status:"ACTIVE"}});
  const context:AuthorizationContext={organizationId:organization.id,userId:user.id,userState:"ACTIVE",
    grants:["report.read","report.manage","report.export","quality_event.read"].map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))};
  const {id:definitionId}=await service.createDefinition(context,{organizationId:context.organizationId,code:"QA-TEST",name:"Synthetic Quality Summary",sourceKey:"QUALITY_EVENT_SUMMARY"});
  return {context,definitionId};
}
type Tenant=Awaited<ReturnType<typeof tenant>>;
async function seed(fixture:Tenant,n:number,hash=digest){
  return db.$queryRaw<{id:string}[]>`
    INSERT INTO "ReportExecution" ("organizationId","reportDefinitionId","reportCode","reportName","sourceKey",parameters,result,"resultSha256","rowCount","executedByUserId","executedAt")
    SELECT ${fixture.context.organizationId}::uuid,${fixture.definitionId}::uuid,'QA-TEST','Synthetic Quality Summary','QUALITY_EVENT_SUMMARY'::"ReportSourceKey",
      '{}'::jsonb,${JSON.stringify(result)}::jsonb,${hash},1,${fixture.context.userId}::uuid,'2026-01-15T23:59:59Z'::timestamptz
    FROM generate_series(1,${n}::int) RETURNING id
  `;
}

describe.skipIf(!enabled)("governed report history on migrated PostgreSQL",()=>{
  let own:Tenant,other:Tenant,ids:string[],foreignId:string,badId:string,finalizedId:string;
  beforeAll(async()=>{
    expect(process.env.DATABASE_URL).toBe(databaseUrl);
    vi.stubEnv("QMS_PUBLIC_ORIGIN",origin);
    own=await tenant();other=await tenant();
    ids=(await seed(own,55)).map(x=>x.id).sort();foreignId=(await seed(other,1))[0].id;
    badId=(await seed(own,1,"a".repeat(64)))[0].id;
    authenticateRequest.mockResolvedValue(own.context);
  });
  afterAll(async()=>{vi.unstubAllEnvs();await db.$disconnect();});
  it("counts and pages tenant-owned metadata with a repeatable UTC/filter scope",async()=>{
    const query="?start=2026-01-15&end=2026-01-15&query=QA-TEST";
    const first=await listHistory(new NextRequest(path+query));expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toContain("no-store");
    const {data:a}=await first.json();expect(a).toMatchObject({total:56,finalizedCount:0,unfinalizedCount:56,hasMore:true,page:1});
    const {data:b}=await (await listHistory(new NextRequest(path+query+"&page=2"))).json();
    expect(a.rows).toHaveLength(50);expect(b.rows).toHaveLength(6);
    expect([...a.rows,...b.rows].map((r:{id:string})=>r.id)).toEqual([...ids,badId].sort());
    expect(a.rows[0]).not.toHaveProperty("result");expect(a.rows[0]).not.toHaveProperty("parameters");
    expect((await (await listHistory(new NextRequest(path+"?query=%25"))).json()).data.total).toBe(0);
    expect((await listHistory(new NextRequest(path+"?page=1&page=2"))).status).toBe(422);
    expect((await listHistory(new NextRequest(path+"?organizationId="+other.context.organizationId))).status).toBe(422);
  });
  it("reviews only exact tenant-scoped stored snapshots and denies unauthorized reads",async()=>{
    expect((await (await detail(new NextRequest(path+"/"+ids[0]),params(ids[0]))).json()).data).toMatchObject({integrity:"VERIFIED",representedCount:3,result});
    expect((await detail(new NextRequest(path+"/"+foreignId),params(foreignId))).status).toBe(404);
    expect((await detail(new NextRequest(path+"/"+randomUUID()),params(randomUUID()))).status).toBe(404);
    expect((await (await detail(new NextRequest(path+"/"+badId),params(badId))).json()).data).toMatchObject({integrity:"REVIEW_REQUIRED",result:null});
    authenticateRequest.mockRejectedValueOnce(new AuthenticationRequiredError());
    expect((await listHistory(new NextRequest(path))).status).toBe(401);
    authenticateRequest.mockResolvedValueOnce({...own.context,grants:[]});
    expect((await listHistory(new NextRequest(path))).status).toBe(403);
  });
  it("requires origin, read/manage grants, reason, and exact digest; finalizes only once",async()=>{
    const url=path+"/"+ids[0],legacy=origin+"/api/reporting/finalized";
    expect((await finalize(mutation(url,review,"https://foreign.example.invalid"),params(ids[0]))).status).toBe(403);
    expect((await finalize(mutation(url,{expectedResultSha256:digest}),params(ids[0]))).status).toBe(422);
    expect((await legacyFinalize(mutation(legacy,{operation:"finalize-execution",reportExecutionId:ids[0]}))).status).toBe(422);
    authenticateRequest.mockResolvedValueOnce({...own.context,grants:own.context.grants.filter(g=>g.permission==="report.read")});
    expect((await finalize(mutation(url,review),params(ids[0]))).status).toBe(403);
    expect((await finalize(mutation(url,{...review,expectedResultSha256:"b".repeat(64)}),params(ids[0]))).status).toBe(409);
    expect((await finalize(mutation(path+"/"+badId,{...review,expectedResultSha256:"a".repeat(64)}),params(badId))).status).toBe(409);
    expect((await finalize(mutation(path+"/"+foreignId,review),params(foreignId))).status).toBe(404);
    const responses=await Promise.all([finalize(mutation(url,review),params(ids[0])),finalize(mutation(url,review),params(ids[0]))]);
    expect(responses.map(r=>r.status).sort()).toEqual([201,409]);
    finalizedId=(await responses.find(r=>r.status===201)!.json()).data.id;
    expect((await (await detail(new NextRequest(url),params(ids[0]))).json()).data).toMatchObject({integrity:"VERIFIED",finalizedId,result});
    const {data}=await (await listHistory(new NextRequest(path+"?state=FINALIZED"))).json();
    expect(data).toMatchObject({total:1,finalizedCount:1,unfinalizedCount:55});
    expect(data.rows[0].id).toBe(ids[0]);
  });
  it("exports exact finalized CSV bytes with an audit receipt and blocks foreign, unauthorized and corrupt exports",async()=>{
    const url=origin+"/api/reporting/finalized?finalizedReportId="+finalizedId;
    authenticateRequest.mockResolvedValueOnce({...own.context,grants:[]});
    expect((await exportReport(new NextRequest(url))).status).toBe(403);
    authenticateRequest.mockResolvedValueOnce(other.context);
    expect((await exportReport(new NextRequest(url))).status).toBe(400);
    const response=await exportReport(new NextRequest(url));expect(response.status).toBe(200);
    const csv=await response.text(),hash=createHash("sha256").update(csv).digest("hex");
    expect(csv).toBe("status,count\nOPEN,3");
    expect(response.headers.get("x-content-sha256")).toBe(hash);
    const audit=await db.auditEvent.findMany({where:{organizationId:own.context.organizationId,entityId:finalizedId}});
    expect(audit).toHaveLength(2);
    expect(audit.find(a=>a.action==="REPORT_FINALIZED")).toMatchObject({reason:review.reason,actorUserId:own.context.userId});
    expect(audit.find(a=>a.action==="REPORT_EXPORTED_CSV")).toMatchObject({newHash:hash,actorUserId:own.context.userId});
    const tampered=[{status:"OPEN",count:99}];
    const [{id}]=await db.$queryRaw<{id:string}[]>`
      INSERT INTO "FinalizedReport" ("organizationId","reportExecutionId","reportCode","reportName","sourceKey",parameters,result,"resultSha256","rowCount","finalizedByUserId")
      VALUES (${own.context.organizationId}::uuid,${ids[1]}::uuid,'QA-TEST','Synthetic Quality Summary','QUALITY_EVENT_SUMMARY','{}'::jsonb,
        ${JSON.stringify(tampered)}::jsonb,${sha256Json(tampered)},1,${own.context.userId}::uuid) RETURNING id`;
    expect((await (await detail(new NextRequest(path+"/"+ids[1]),params(ids[1]))).json()).data).toMatchObject({integrity:"REVIEW_REQUIRED",result:null});
    expect((await exportReport(new NextRequest(origin+"/api/reporting/finalized?finalizedReportId="+id))).status).toBe(400);
    expect(await db.auditEvent.count({where:{organizationId:own.context.organizationId,entityId:id,action:"REPORT_EXPORTED_CSV"}})).toBe(0);
    await expect(db.$executeRaw`DELETE FROM "ReportExecution" WHERE id=${ids[2]}::uuid`).rejects.toThrow("append-only");
    await expect(db.$executeRaw`DELETE FROM "FinalizedReport" WHERE id=${finalizedId}::uuid`).rejects.toThrow("append-only");
  });
  it("handles a real executed report with zero matches and supports the tightened legacy path",async()=>{
    const execution=await service.execute(own.context,{organizationId:own.context.organizationId,reportDefinitionId:own.definitionId,parameters:{status:"CLOSED"}});
    const data=(await (await detail(new NextRequest(path+"/"+execution.executionId),params(execution.executionId))).json()).data;
    expect(data).toMatchObject({integrity:"VERIFIED",result:[],representedCount:0,rowCount:0});
    const finalized=await legacyFinalize(mutation(origin+"/api/reporting/finalized",{operation:"finalize-execution",reportExecutionId:execution.executionId,expectedResultSha256:data.resultSha256,reason:"Reviewed empty report"}));
    expect(finalized.status).toBe(200);
    const {id}=(await finalized.json()).data;
    expect(await (await exportReport(new NextRequest(origin+"/api/reporting/finalized?finalizedReportId="+id))).text()).toBe("status,count");
  });
  it("resolves an exact reported document or record in the existing authorized library, never a foreign identity",async()=>{
    const first=await tenant(),second=await tenant();
    async function identities(t:Tenant) {
      const {organizationId,userId}=t.context;
      const type=await db.documentType.create({data:{organizationId,code:"REP-SOP",name:"Synthetic procedure"}});
      const doc=await db.document.create({data:{organizationId,documentTypeId:type.id,documentNumber:"REP-DOC",title:"Synthetic document"}});
      const otherDoc=await db.document.create({data:{organizationId,documentTypeId:type.id,documentNumber:"REP-DOC-2",title:"Other synthetic document"}});
      for(const documentId of [doc.id,otherDoc.id])await db.documentVersion.create({data:{organizationId,documentId,versionNumber:1,revisionLabel:"1.0",authoredByUserId:userId,contentHash:"a".repeat(64),changeSummary:"Initial synthetic revision"}});
      const recordType=randomUUID(),recordId=randomUUID();
      await db.$executeRaw`INSERT INTO "RecordType" ("id","organizationId","code","name") VALUES (${recordType}::uuid,${organizationId}::uuid,'REP-REC','Synthetic record type')`;
      await db.$executeRaw`INSERT INTO "QualityRecord" ("id","organizationId","recordTypeId","recordNumber","title","createdByUserId") VALUES (${recordId}::uuid,${organizationId}::uuid,${recordType}::uuid,'REP-REC','Synthetic record',${userId}::uuid)`;
      return {documentId:doc.id,recordId};
    }
    const local=await identities(first),foreign=await identities(second);
    const actor={...first.context,grants:[...first.context.grants,...["document.read","record.read"].map(permission=>({permission,scopeType:"ORGANIZATION" as const,scopeId:null}))]};
    authenticateRequest.mockResolvedValue(actor);
    const readDocuments=(id:string)=>documentList(new NextRequest(origin+"/api/documents?documentId="+id));
    const readRecords=(id:string)=>recordList(new NextRequest(origin+"/api/records/register?recordId="+id));
    const documents=await readDocuments(local.documentId);expect(documents.status).toBe(200);
    expect((await documents.json()).data.items.map((row:{documentId:string})=>row.documentId)).toEqual([local.documentId]);
    expect((await (await readDocuments(foreign.documentId)).json()).data.items).toEqual([]);
    expect((await (await documentList(new NextRequest(origin+"/api/documents?folderId=unfiled&documentId="+local.documentId))).json()).data.items).toHaveLength(1);
    expect((await documentList(new NextRequest(origin+"/api/documents?documentId="+local.documentId+"&documentId="+foreign.documentId))).status).toBe(422);
    const records=await readRecords(local.recordId);expect(records.status).toBe(200);
    expect((await records.json()).data).toMatchObject({total:1,rows:[{id:local.recordId}]});
    expect((await (await readRecords(foreign.recordId)).json()).data).toMatchObject({total:0,rows:[]});
    authenticateRequest.mockResolvedValue(first.context);
    expect((await readDocuments(local.documentId)).status).toBe(403);
    expect((await readRecords(local.recordId)).status).toBe(403);
    authenticateRequest.mockResolvedValue(own.context);
  },30000);
  it("executes every approved source in migrated PostgreSQL and preserves one count per current assessed entity",async()=>{
    const full={...own.context,grants:[...own.context.grants,...[...new Set(reportSourceKeys.map(k=>reportSourceCatalog[k].permission))].map(permission=>({permission,scopeType:"ORGANIZATION" as const,scopeId:null}))]};
    const makeFixtures=async({context}:{context:AuthorizationContext})=>{
      const {organizationId,userId}=context;
      await db.$executeRaw`INSERT INTO "Employee" ("organizationId","employeeNumber","firstName","lastName") VALUES (${organizationId}::uuid,'REP-EMP','Synthetic','Employee')`;
      const [{id:riskId}]=await db.$queryRaw<{id:string}[]>`INSERT INTO "RiskRecord" ("organizationId","riskNumber",title,process,description,"createdByUserId")
        VALUES (${organizationId}::uuid,'REP-RISK','Synthetic risk','Synthetic process','Synthetic finding',${userId}::uuid) RETURNING id`;
      for(const [revision,disposition] of [[1,"OPEN"],[2,"MITIGATING"]] as const)
        await db.$executeRaw`INSERT INTO "RiskAssessment" ("organizationId","riskId",revision,disposition,likelihood,impact,controls,rationale,"ownerUserId","reviewDueAt","recordedByUserId")
          VALUES (${organizationId}::uuid,${riskId}::uuid,${revision}::int,${disposition}::"RiskDisposition",2,2,'Synthetic controls','Synthetic rationale',${userId}::uuid,'2027-01-31'::date,${userId}::uuid)`;
      const [{id:supplierId}]=await db.$queryRaw<{id:string}[]>`INSERT INTO "Supplier" ("organizationId","supplierNumber",name,"createdByUserId")
        VALUES (${organizationId}::uuid,'REP-S1','Synthetic Supplier',${userId}::uuid) RETURNING id`;
      await db.$executeRaw`INSERT INTO "Supplier" ("organizationId","supplierNumber",name,"createdByUserId")
        VALUES (${organizationId}::uuid,'REP-S2','Unassessed Supplier',${userId}::uuid)`;
      for(const [revision,disposition] of [[1,"QUALIFIED"],[2,"CONDITIONAL"]] as const)
        await db.$executeRaw`INSERT INTO "SupplierQualification" ("organizationId","supplierId",revision,disposition,evidence,"reviewDueOn","recordedByUserId")
          VALUES (${organizationId}::uuid,${supplierId}::uuid,${revision}::int,${disposition},'Synthetic evidence','2027-01-31'::date,${userId}::uuid)`;
    };
    await makeFixtures(own);await makeFixtures(other);
    authenticateRequest.mockResolvedValue(full);
    const api=origin+"/api/reporting";
    const catalog=await listDefinitions(new NextRequest(api+"?catalog=1"));
    expect((await catalog.json()).data).toEqual(reportSourceKeys);
    const expected:Partial<Record<(typeof reportSourceKeys)[number],{status:string;count:number}[]>>={
      PERSONNEL_SUMMARY:[{status:"ACTIVE",count:1}],RISK_DISPOSITION_SUMMARY:[{status:"MITIGATING",count:1}],
      SUPPLIER_QUALIFICATION_SUMMARY:[{status:"CONDITIONAL",count:1},{status:"UNASSESSED",count:1}],
    };
    for(const sourceKey of reportSourceKeys){
      const def=await service.ensureStandardDefinition(full,{organizationId:full.organizationId,sourceKey});
      const execution=await service.execute(full,{organizationId:full.organizationId,reportDefinitionId:def.id});
      expect(execution.result).toEqual(expected[sourceKey]??[]);
      const stored=await detail(new NextRequest(path+"/"+execution.executionId),params(execution.executionId));
      expect((await stored.json()).data).toMatchObject({integrity:"VERIFIED",sourceKey,representedCount:(expected[sourceKey]??[]).reduce((sum,row)=>sum+row.count,0)});
    }
    // Exercise every approved source's actual reference projection, including
    // currently empty populations. The synthetic historical group is immutable.
    for(const sourceKey of reportSourceKeys){
      const def=await service.ensureStandardDefinition(full,{organizationId:full.organizationId,sourceKey});
      const group=expected[sourceKey]?.[0]??{status:reportSourceCatalog[sourceKey].statuses[0],count:2};
      const hash=sha256Json([group]);
      const [{id}]=await db.$queryRaw<{id:string}[]>`
        INSERT INTO "ReportExecution" ("organizationId","reportDefinitionId","reportCode","reportName","sourceKey",parameters,result,"resultSha256","rowCount","executedByUserId")
        VALUES (${full.organizationId}::uuid,${def.id}::uuid,${sourceKey},'Synthetic source follow-up',${sourceKey}::"ReportSourceKey",'{}'::jsonb,${JSON.stringify([group])}::jsonb,${hash},1,${full.userId}::uuid) RETURNING id`;
      const response=await sourceRecords(new NextRequest(path+"/"+id+"/source-records?status="+group.status+"&expectedResultSha256="+hash),params(id));
      expect(response.status,sourceKey).toBe(200);
      const {data}=await response.json();
      expect(data).toMatchObject({executionId:id,sourceKey,status:group.status,storedCount:group.count,total:expected[sourceKey]?.[0]?.count??0});
      for(const row of data.rows){
        expect(Object.keys(row).sort()).toEqual(["href","id","reference","status"]);
        expect(row.status).toBe(group.status);
        expect(row.reference).toMatch(/^REP-/);
        expect(row.href).toContain(row.id);
      }
    }
    // Old revisions no longer count, even if the caller explicitly filters them.
    for(const [sourceKey,status] of [["RISK_DISPOSITION_SUMMARY","OPEN"],["SUPPLIER_QUALIFICATION_SUMMARY","QUALIFIED"]] as const){
      const def=await service.ensureStandardDefinition(full,{organizationId:full.organizationId,sourceKey});
      const filtered=await service.execute(full,{organizationId:full.organizationId,reportDefinitionId:def.id,parameters:{status}});
      expect(filtered.result).toEqual([]);
    }
    authenticateRequest.mockResolvedValue(own.context);
  });
  it("reuses standard definitions under concurrency and hides every report surface after source access is revoked",async()=>{
    const {organizationId}=own.context,api=origin+"/api/reporting";
    const reader={...own.context,grants:[...own.context.grants,{permission:"personnel.read",scopeType:"ORGANIZATION" as const,scopeId:null}]};
    authenticateRequest.mockResolvedValue(reader);
    const foreignManager={...other.context,grants:[...other.context.grants,{permission:"personnel.read",scopeType:"ORGANIZATION" as const,scopeId:null}]};
    const newDefinitions=await Promise.all([1,2].map(()=>service.ensureStandardDefinition(foreignManager,{organizationId:other.context.organizationId,sourceKey:"PERSONNEL_SUMMARY"})));
    expect(newDefinitions[0].id).toBe(newDefinitions[1].id);
    expect(newDefinitions.map(d=>d.created).sort()).toEqual([false,true]);
    expect(await db.auditEvent.count({where:{organizationId:other.context.organizationId,entityId:newDefinitions[0].id,action:"REPORT_DEFINITION_CREATED"}})).toBe(1);
    // The standard exists from the previous integration case; both requests must return the same identity.
    const [a,b]=await Promise.all([1,2].map(()=>reportCommand(mutation(api,{operation:"ensure-standard-definition",sourceKey:"PERSONNEL_SUMMARY"}))));
    expect(a.status).toBe(200);expect(b.status).toBe(200);
    const def=(await a.json()).data;
    expect((await b.json()).data).toEqual(def);
    expect(def.created).toBe(false);
    expect(await db.auditEvent.count({where:{organizationId,entityId:def.id,action:"REPORT_DEFINITION_CREATED"}})).toBe(1);
    const view=await service.saveView(reader,{organizationId,reportDefinitionId:def.id,name:"Synthetic active employees",parameters:{status:"ACTIVE"}});
    const execution=await service.execute(reader,{organizationId,reportDefinitionId:def.id,savedViewId:view.id});
    const url=path+"/"+execution.executionId;
    const final=await finalize(mutation(url,{expectedResultSha256:execution.resultSha256,reason:"Reviewed personnel summary"}),params(execution.executionId));
    expect(final.status).toBe(201);
    const {id}= (await final.json()).data,exportUrl=origin+"/api/reporting/finalized?finalizedReportId="+id;
    const revoked=own.context;authenticateRequest.mockResolvedValue(revoked);
    const catalog=(await (await listDefinitions(new NextRequest(api+"?catalog=1"))).json()).data;
    expect(catalog).not.toContain("PERSONNEL_SUMMARY");
    expect((await service.listDefinitions(revoked,organizationId)).map(r=>r.id)).not.toContain(def.id);
    expect(await service.listSavedViews(revoked,organizationId,def.id)).toEqual([]);
    expect(await service.listExecutions(revoked,organizationId,def.id)).toEqual([]);
    await expect(service.execute(revoked,{organizationId,reportDefinitionId:def.id})).rejects.toThrow("Active report definition not found");
    await expect(service.deleteSavedView(revoked,{organizationId,savedViewId:view.id})).rejects.toThrow("Saved report view not found");
    expect((await (await listHistory(new NextRequest(path+"?sourceKey=PERSONNEL_SUMMARY"))).json()).data).toMatchObject({total:0,rows:[]});
    expect((await detail(new NextRequest(url),params(execution.executionId))).status).toBe(404);
    expect((await finalize(mutation(url,{expectedResultSha256:execution.resultSha256,reason:"Not authorized"}),params(execution.executionId))).status).toBe(404);
    expect((await exportReport(new NextRequest(exportUrl))).status).toBe(400);
    expect((await (await exportReport(new NextRequest(origin+"/api/reporting/finalized"))).json()).data.map((r:{id:string})=>r.id)).not.toContain(id);
    expect((await reportCommand(mutation(api,{operation:"ensure-standard-definition",sourceKey:"PERSONNEL_SUMMARY"}))).status).toBe(403);
  });

  it("reviews a current source page without changing or inferring membership in the verified historic snapshot",async()=>{
    const fixture=await tenant(),{context}=fixture,{organizationId}=context;
    const [historic]=await seed(fixture,1);
    const [corrupt]=await seed(fixture,1,"a".repeat(64));
    const insert=async(tenantContext:AuthorizationContext,n:number)=>{
      await db.$executeRaw`INSERT INTO "QualityEvent" ("organizationId","eventNumber",type,severity,summary,"discoveredAt","reportedByUserId")
        SELECT ${tenantContext.organizationId}::uuid,'FOLLOW-'||g,'NONCONFORMANCE','LOW','Private synthetic content',CURRENT_TIMESTAMP,${tenantContext.userId}::uuid FROM generate_series(1,${n}::int) g`;
    };
    await insert(context,53);await insert(other.context,1);
    authenticateRequest.mockResolvedValue(context);
    const url=(id:string,status="OPEN",hash=digest)=>path+"/"+id+"/source-records?status="+status+"&expectedResultSha256="+hash;
    const read=(id=historic.id,query=url(id))=>sourceRecords(new NextRequest(query),params(id));
    const first=await read();expect(first.status).toBe(200);expect(first.headers.get("cache-control")).toContain("no-store");
    const a=(await first.json()).data,b=(await (await read(historic.id,url(historic.id)+"&page=2")).json()).data;
    expect(a).toMatchObject({storedCount:3,total:53,page:1,pageSize:50,hasMore:true});
    expect(b).toMatchObject({storedCount:3,total:53,page:2,hasMore:false});
    const rows=[...a.rows,...b.rows];expect(rows).toHaveLength(53);
    expect(new Set(rows.map((r:{id:string})=>r.id)).size).toBe(53);
    expect(rows.map((r:{id:string})=>r.id)).toEqual(rows.map((r:{id:string})=>r.id).sort());
    expect(JSON.stringify(rows)).not.toContain("Private synthetic content");
    expect((await read(foreignId)).status).toBe(404);
    expect((await read(corrupt.id,url(corrupt.id,"OPEN","a".repeat(64)))).status).toBe(409);
    expect((await read(historic.id,url(historic.id,"CLOSED"))).status).toBe(409);
    expect((await read(historic.id,url(historic.id,"OPEN","b".repeat(64)))).status).toBe(409);
    for(const extra of ["&status=OPEN","&organizationId="+other.context.organizationId,"&page=0","&page=1e2"])
      expect((await read(historic.id,url(historic.id)+extra)).status).toBe(422);
    authenticateRequest.mockResolvedValueOnce({...context,grants:context.grants.filter(g=>g.permission!=="quality_event.read")});
    expect((await read()).status).toBe(404);
    authenticateRequest.mockResolvedValueOnce({...context,grants:[]});expect((await read()).status).toBe(403);
    authenticateRequest.mockRejectedValueOnce(new AuthenticationRequiredError());expect((await read()).status).toBe(401);
    await db.$executeRaw`UPDATE "QualityEvent" SET status='INVESTIGATING' WHERE "organizationId"=${organizationId}::uuid AND "eventNumber"='FOLLOW-1'`;
    expect((await (await read()).json()).data).toMatchObject({storedCount:3,total:52});
    expect((await (await detail(new NextRequest(path+"/"+historic.id),params(historic.id))).json()).data).toMatchObject({result,resultSha256:digest});
    expect(await db.auditEvent.count({where:{organizationId,entityId:historic.id,action:"REPORT_EXPORTED_CSV"}})).toBe(0);
    authenticateRequest.mockResolvedValue(own.context);
  });

});
