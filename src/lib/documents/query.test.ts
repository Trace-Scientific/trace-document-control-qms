import { describe,expect,it } from "vitest";
import type { AuthorizationContext } from "../security/authorization";
import { DocumentCursorError,DocumentQueryService,type DocumentQueryStore } from "./query";
const reader:AuthorizationContext={userId:"u1",organizationId:"org-1",userState:"ACTIVE",grants:[{permission:"document.read",scopeType:"ORGANIZATION",scopeId:null}]};
const row=(id:string,date:string)=>({id,documentId:"d1",documentNumber:"SOP-001",title:"Specimen Handling",type:"Procedure",versionNumber:1,revisionLabel:"1.0",status:"DRAFT" as const,owner:"Test User",effectiveAt:null,reviewDueAt:null,createdAt:new Date(date)});
function fixture(){const calls:unknown[]=[];const store:DocumentQueryStore={async list(input){calls.push(input);return[row("10000000-0000-4000-8000-000000000003","2026-08-03T00:00:00Z"),row("10000000-0000-4000-8000-000000000002","2026-08-02T00:00:00Z"),row("10000000-0000-4000-8000-000000000001","2026-08-01T00:00:00Z")]},async listTypes(){return[{id:"t1",code:"SOP",name:"Procedure"}]},async detail(organizationId,versionId){if(organizationId!=="org-1"||versionId!=="10000000-0000-4000-8000-000000000001")return null;const version={...row(versionId,"2026-08-01T00:00:00Z"),lockVersion:0,contentText:"Controlled content",contentHash:"a".repeat(64),changeSummary:"Initial",file:null};return{selected:version,versions:[version],assignments:[],reviewers:[{id:"reviewer-1",name:"Quality Reviewer"}]};}};return{store,calls};}
describe("document query",()=>{it("enforces tenant authorization and returns an opaque next cursor",async()=>{const f=fixture(),service=new DocumentQueryService(f.store);const result=await service.list(reader,{organizationId:"org-1",limit:2,query:" SOP "});expect(result.items).toHaveLength(2);expect(result.nextCursor).toBeTruthy();expect(f.calls[0]).toMatchObject({organizationId:"org-1",query:"SOP",limit:3});await expect(service.list(reader,{organizationId:"org-2"})).rejects.toThrow("Access denied");});it("rejects malformed cursors before querying",async()=>{await expect(new DocumentQueryService(fixture().store).list(reader,{organizationId:"org-1",cursor:"not-a-cursor"})).rejects.toBeInstanceOf(DocumentCursorError);});it("loads tenant-scoped detail and version history",async()=>{const result=await new DocumentQueryService(fixture().store).detail(reader,{organizationId:"org-1",versionId:"10000000-0000-4000-8000-000000000001"});expect(result.selected.contentText).toBe("Controlled content");expect(result.versions).toHaveLength(1);await expect(new DocumentQueryService(fixture().store).detail(reader,{organizationId:"org-1",versionId:"20000000-0000-4000-8000-000000000001"})).rejects.toThrow("Access denied");});});

it("passes exact document identity and folder intersection through tenant authorization",async()=>{const f=fixture(),service=new DocumentQueryService(f.store);const documentId="10000000-0000-4000-8000-000000000001";await service.list(reader,{organizationId:"org-1",documentId,folderId:"unfiled"});expect(f.calls[0]).toMatchObject({organizationId:"org-1",documentId,folderId:"unfiled"});await expect(service.list({...reader,grants:[]},{organizationId:"org-1",documentId})).rejects.toThrow("Access denied");expect(f.calls).toHaveLength(1);});

it("requires read and create for unbound draft candidates and forwards exact scope",async()=>{
  const f=fixture(),service=new DocumentQueryService(f.store);
  await expect(service.list(reader,{organizationId:"org-1",status:"DRAFT",attachment:"unbound"})).rejects.toThrow("Access denied");
  const manager:AuthorizationContext={...reader,grants:[...reader.grants,{permission:"document.create",scopeType:"ORGANIZATION",scopeId:null}]};
  await expect(service.list(manager,{organizationId:"org-1",status:"EFFECTIVE",attachment:"unbound"})).rejects.toBeInstanceOf(DocumentCursorError);
  await expect(service.list(manager,{organizationId:"other",status:"DRAFT",attachment:"unbound"})).rejects.toThrow("Access denied");
  expect(f.calls).toHaveLength(0);
  await service.list(manager,{organizationId:"org-1",status:"DRAFT",attachment:"unbound",query:" 100%_ ",limit:25,folderId:"unfiled"});
  expect(f.calls[0]).toMatchObject({organizationId:"org-1",status:"DRAFT",attachment:"unbound",query:"100%_",limit:26,folderId:"unfiled"});
});

it("applies recursive scope, current or review-date status only after tenant authorization",async()=>{
  const f=fixture(),service=new DocumentQueryService(f.store),folderId="10000000-0000-4000-8000-000000000001";
  for(const status of ["CURRENT","REVIEW_DUE"] as const){
    await service.list(reader,{organizationId:"org-1",folderId,includeSubfolders:"true",status});
    expect(f.calls.at(-1)).toMatchObject({organizationId:"org-1",folderId,includeSubfolders:"true",status});
  }
  for(const folderId of [undefined,"unfiled"])await expect(service.list(reader,{organizationId:"org-1",folderId,includeSubfolders:"true"})).rejects.toBeInstanceOf(DocumentCursorError);
  await expect(service.list(reader,{organizationId:"foreign",folderId,includeSubfolders:"true"})).rejects.toThrow("Access denied");
  expect(f.calls).toHaveLength(2);
});
